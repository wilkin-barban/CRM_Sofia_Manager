"""Report CRM web image retention without changing Docker or deployment state."""
import argparse
from contextlib import contextmanager
import fcntl
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

from web_only_state import (
    SUPPORTED_DOCKER_ENDPOINT, parse_v2_release_env, read_safe_state_file,
    validate_v2_bundle_state,
)

REPOSITORIES = {"asados-web", "crm-sofia-web"}
CONTAINER = "crm-sofia-web"
IID = re.compile(r"sha256:[0-9a-f]{64}")
HEX = re.compile(r"[0-9a-f]{64}")
LABEL = "com.docker.compose."
FMT = (
    '{{json .Id}}', '{{json .Image}}', '{{json .State.Status}}',
    '{{if .State.Health}}{{json .State.Health.Status}}{{else}}null{{end}}',
    *(f'{{{{json (index .Config.Labels "{LABEL}{key}")}}}}'
      for key in ("project", "service", "project.working_dir",
                  "project.config_files", "config-hash")),
    '{{json .NetworkSettings.Networks}}',
)


def docker(*args, cwd=None, input_text=None):
    env = {k: v for k, v in os.environ.items()
           if not k.startswith(("COMPOSE_", "DOCKER_"))}
    return subprocess.run(
        ["docker", "--host", SUPPORTED_DOCKER_ENDPOINT, *args],
        check=True, capture_output=True, text=True, cwd=cwd, input=input_text,
        env=env, timeout=20,
    ).stdout.strip()


@contextmanager
def state_lock(state_root):
    """Use the deployer's existing lock read-only; never create or truncate it."""
    if state_root.resolve(strict=True) != state_root:
        raise ValueError("invalid state directory")
    mode = state_root.stat()
    if not stat.S_ISDIR(mode.st_mode) or mode.st_uid != os.geteuid() or stat.S_IMODE(mode.st_mode) != 0o700:
        raise ValueError("unsafe state directory")
    path = state_root / "deploy.lock"
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o600:
            raise ValueError("unsafe lock")
        fcntl.flock(fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
        yield
        if not os.path.samestat(info, path.lstat()):
            raise ValueError("lock changed")
    finally:
        os.close(fd)


def snapshot(root, project, run=docker):
    result = json.loads(run("container", "inspect", "--format",
                            "[" + ",".join(FMT) + "]", CONTAINER))
    cid, image, status, health, owner, service, workdir, config, digest, networks = result
    if ((status, health, owner, service, workdir) !=
            ("running", "healthy", project, "web", str(root))
            or not HEX.fullmatch(cid) or not IID.fullmatch(image)
            or not HEX.fullmatch(digest) or not isinstance(networks, dict) or not networks):
        raise ValueError("unverified web identity")
    return cid, image, config, digest, tuple(sorted(networks))


def parse_inventory(output):
    present, aliases = set(), {}
    for row in output.splitlines():
        repo, tag, image = row.split("\t")
        if not IID.fullmatch(image):
            raise ValueError("invalid Docker image ID")
        present.add(image)
        if repo in REPOSITORIES and tag != "<none>":
            ref = f"{repo}:{tag}"
            if ref in aliases and aliases[ref] != image:
                raise ValueError("ambiguous image reference")
            aliases[ref] = image
    return present, aliases


def inventory(run=docker):
    return parse_inventory(run("image", "ls", "--all", "--no-trunc", "--format",
                               "{{.Repository}}\t{{.Tag}}\t{{.ID}}"))


def resolved_hash(root, project, config, run=docker):
    cmd = ("compose", "--project-name", project, "--project-directory", str(root))
    resolved = run(*cmd, "--file", config, "config", "--format", "json", cwd=root)
    service, digest = run(*cmd, "--file", "-", "config", "--hash", "web",
                          cwd=root, input_text=resolved).split()
    if service != "web" or not HEX.fullmatch(digest):
        raise ValueError("invalid rendered web hash")
    return digest


def classify(active, current, previous, present, aliases):
    if active not in present:
        raise ValueError("active image not in inventory")
    distinct = previous if active == current else current
    blockers = []
    if distinct == active:
        blockers.append("no_distinct_rollback_image")
    elif distinct not in present:
        blockers.append("alternate_image_missing")
    groups = {}
    for ref, image in sorted(aliases.items()):
        groups.setdefault(image, []).append(ref)
    # Inventory is not provenance. All observed images are preserved in this phase.
    return {
        "mode": "report-only",
        "active_image": active,
        "recorded_deployed_image": current,
        "recorded_previous_image": previous,
        "protected_ids": sorted({active, current, previous, *groups}),
        "images": [{"id": image, "aliases": groups.get(image, []), "present": image in present}
                   for image in sorted({active, current, previous, *groups})],
        "retention_blockers": blockers,
        "deletion_candidates": [],
        "deletion_enabled": False,
    }


def collect(root, state_root, project, run=docker):
    with state_lock(state_root):
        state_file = str(state_root / "release.env")
        raw = read_safe_state_file(state_file)
        state = parse_v2_release_env(raw)
        if Path(state["BUNDLE_DIR"]).parent != state_root:
            raise ValueError("bundle not in protected state directory")
        live = snapshot(root, project, run)
        _, active, config, digest, networks = live
        bundle = validate_v2_bundle_state(
            state, expected_root=str(root), expected_endpoint=SUPPORTED_DOCKER_ENDPOINT,
            expected_project=project, expected_networks=networks,
        )
        current, previous = bundle["candidate_image_id"], bundle["current_image_id"]
        bindings = {
            str(Path(bundle["bundle_dir"]) / "candidate-compose.json"): current,
            bundle["rollback_compose_path"]: previous,
        }
        if bindings.get(config) != active or resolved_hash(root, project, config, run) != digest:
            raise ValueError("active configuration does not match the verified bundle")
        present, aliases = inventory(run)
        report = classify(active, current, previous, present, aliases)
        if (live != snapshot(root, project, run) or raw != read_safe_state_file(state_file)
                or (present, aliases) != inventory(run)):
            raise ValueError("state changed during report")
        return report


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--root", default=Path(__file__).resolve().parents[1], type=Path)
    p.add_argument("--state-root", default=os.environ.get("ASADOS_DEPLOY_STATE_ROOT", "/var/lib/asados/deploy"), type=Path)
    p.add_argument("--project", default=os.environ.get("ASADOS_COMPOSE_PROJECT", "crm_sofia_manager"))
    args = p.parse_args()
    try:
        print(json.dumps(collect(args.root.absolute(), args.state_root.absolute(), args.project), indent=2))
    except BlockingIOError:
        print("Deploy lock busy; report skipped.", file=sys.stderr)
        return 2
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError):
        print("Cannot verify CRM web deployment, Compose or local image inventory.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())

import csv
import json
import os
import sys
from pathlib import Path


def harden(pdk_root, run):
    from librelane.flows.classic import Classic
    from librelane.steps.odb import InsertECOBuffers, OdbpyStep

    class LocalRepair(InsertECOBuffers):
        id = "Odb.VcpuLocalRepair"
        name = "Repair CPU data nets"
        repair_pass = 1

        def get_script_path(self):
            return str(Path(__file__).with_name("repair_gds.py").resolve())

        def get_command(self):
            return super().get_command() + ["--repair-pass", str(self.repair_pass)]

        def run(self, state_in, **kwargs):
            return OdbpyStep.run(self, state_in, **kwargs)

    class FollowupRepair(LocalRepair):
        id = "Odb.VcpuFollowupRepair"
        name = "Repair remaining CPU data nets"
        repair_pass = 2

    flow = Classic.Substitute({
        "+OpenROAD.RepairDesignPostGRT": LocalRepair,
        "+Odb.VcpuLocalRepair": FollowupRepair,
    })(
        "src/config_merged.json",
        pdk="gf180mcuD",
        pdk_root=pdk_root,
        config_override_strings=[
            "RUN_POST_GRT_DESIGN_REPAIR=true",
            "GRT_DESIGN_REPAIR_MAX_SLEW_PCT=45",
            "CTS_SINK_CLUSTERING_SIZE=8",
            "CTS_SINK_CLUSTERING_MAX_DIAMETER=100",
            "CTS_DISTANCE_BETWEEN_BUFFERS=80",
        ],
    )
    flow.start(_force_run_dir=run)


def verify(run):
    sys.path.insert(0, str(Path("tt").resolve()))
    from librelane_utils import write_pdk_json
    from project import Project

    with (run / "final/metrics.csv").open() as file:
        metrics = dict(csv.reader(file))

    rows = ["| Check | Result |", "| --- | --- |"]
    failed = []
    for label, metric in [
        ("Max slew violations", "design__max_slew_violation__count"),
        ("Max fanout violations", "design__max_fanout_violation__count"),
        ("Max capacitance violations", "design__max_cap_violation__count"),
        ("Routing DRC errors", "route__drc_errors"),
        ("Routed antenna violations", "route__antenna_violation__count"),
        ("Magic DRC errors", "magic__drc_error__count"),
        ("LVS errors", "design__lvs_error__count"),
    ]:
        value = int(metrics[metric])
        rows.append(f"| {label} | {value} |")
        if value:
            failed.append(label)

    for check in ("setup", "hold"):
        slack = float(metrics[f"timing__{check}__ws"])
        rows.append(f"| Worst {check} slack | {slack:.3f} ns |")
        if slack < 0:
            failed.append(check)

    summary = "\n".join(rows) + "\n"
    print(summary, end="")
    if summary_path := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary_path, "a") as file:
            file.write(summary)
    if failed:
        raise SystemExit("GDS signoff failed for " + ", ".join(failed))

    project = Project(0, "unknown", os.getcwd(), "gf180mcuD", is_user_project=True)
    write_pdk_json(project.tech, json.loads((run / "resolved.json").read_text()), run / "pdk.json")
    commit = {
        "app": f"Tiny Tapeout {project.get_tt_tools_version()}",
        "repo": project.get_git_remote(),
        "commit": project.get_git_commit_hash(),
        "workflow_url": project.get_workflow_url(),
    }
    (run / "final/commit_id.json").write_text(json.dumps(commit, indent=2) + "\n")


if __name__ == "__main__":
    if sys.argv[1] == "--verify":
        verify(Path(sys.argv[2]))
    else:
        harden(sys.argv[1], sys.argv[2])

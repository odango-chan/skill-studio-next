"""Mechanical checks for the ten PPT-specific architecture constraints.

This verifies the authored Archify JSON. Rendered evidence is collected
separately by Archify browser-check / visual-check and the OCR scripts.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "artifacts" / "skill-studio-next-architecture-ppt"
SPEC = OUT / "01-overall-product-architecture-ppt.json"


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    data = json.loads(SPEC.read_text(encoding="utf-8"))
    components = {item["id"]: item for item in data["components"]}
    connections = data["connections"]
    boundaries = data["boundaries"]
    cards = data["cards"]
    all_text = json.dumps(data, ensure_ascii=False)

    def edge_ids() -> set[str]:
        return {edge.get("id", "") for edge in connections}

    def connection_matches(**needles: str) -> list[dict]:
        found = []
        for edge in connections:
            if all(edge.get(key) == value for key, value in needles.items()):
                found.append(edge)
        return found

    def check(check_id: str, requirement: str, passed: bool, evidence: str) -> dict:
        return {
            "id": check_id,
            "requirement": requirement,
            "status": "PASS" if passed else "FAIL",
            "evidence": evidence,
        }

    checks: list[dict] = []
    checks.append(
        check(
            "AC-01",
            "A / B / C are three responsibility layers",
            all(
                label in [boundary["label"] for boundary in boundaries]
                for label in (
                    "A · VS Code Extensions（独立演进）",
                    "B · DSH Cordis Plugins（仅两个独立 Plugin · 独立演进）",
                    "C · DSH for VS Code（双宿主协同 · 独立演进）",
                )
            ),
            "Three region boundaries are present with A/B/C labels.",
        )
    )
    checks.append(
        check(
            "AC-02",
            "A / B / C retain independent installation and use",
            "独立安装" in all_text
            and "（C · 独立）" in all_text
            and "ca-mode（独立）" in all_text
            and "dsh-theme（独立）" in all_text
            and "独立演进" in all_text,
            "A sublabels: 独立安装; B labels: ca-mode（独立）/ dsh-theme（独立）; C label: C · 独立; boundaries: 独立演进.",
        )
    )
    pack_targets = {
        edge["to"] for edge in connections if edge.get("from") == "pack"
    }
    pack_labels = {
        edge.get("label") for edge in connections if edge.get("from") == "pack"
    }
    checks.append(
        check(
            "AC-03",
            "Extension Pack combines only A-side Extensions and C",
            pack_targets == {"pe", "py", "theme", "c"}
            and pack_labels == {"组合安装"}
            and all(
                edge.get("variant") == "dashed"
                for edge in connections
                if edge.get("from") == "pack"
            ),
            f"pack targets={sorted(pack_targets)}; labels={sorted(pack_labels)}; all dashed.",
        )
    )
    c_manage = [
        edge
        for edge in connections
        if edge.get("from") == "c"
        and edge.get("to") == "host"
        and "创建 / 启动 / 管理受控实例" in edge.get("label", "")
    ]
    checks.append(
        check(
            "AC-04",
            "C creates, starts, and manages its own controlled DSH instance",
            len(c_manage) == 1 and c_manage[0].get("variant") == "emphasis",
            f"edge manage-instance: {json.dumps(c_manage, ensure_ascii=False)}",
        )
    )
    checks.append(
        check(
            "AC-05",
            "Each VS Code window uses an independent DSH_HOME / Profile",
            "每窗口独立 DSH_HOME / Profile" in components["host"].get("sublabel", ""),
            f"host sublabel: {components['host'].get('sublabel')}",
        )
    )
    b_nodes = [
        node_id
        for node_id in components
        if node_id in {"ca_mode", "dsh_theme"}
    ]
    b_boundary = next(
        boundary for boundary in boundaries if set(boundary["wraps"]) == {"ca_mode", "dsh_theme"}
    )
    third_plugin_names = ("dsh-studio", "companion", "bundle")
    checks.append(
        check(
            "AC-06",
            "B has only the two independent Plugins ca-mode and dsh-theme",
            set(b_nodes) == {"ca_mode", "dsh_theme"}
            and "仅两个独立 Plugin" in b_boundary["label"]
            and not any(name in all_text.lower() for name in third_plugin_names),
            "B nodes are exactly ca_mode and dsh_theme; boundary says 仅两个独立 Plugin; no studio/companion/bundle wording.",
        )
    )
    chat_edges = [
        edge
        for edge in connections
        if edge.get("from") in {"c", "host"} and edge.get("to") in {"c", "host"}
    ]
    checks.append(
        check(
            "AC-07",
            "Ordinary Chat path is DSH Chat UI ↔ Local Bridge ↔ controlled DSH Web Host",
            "真实 DSH Chat UI ↔ Local Bridge" in components["c"].get("sublabel", "")
            and any(
                edge.get("from") == "c"
                and edge.get("to") == "host"
                and "Chat 请求" in edge.get("label", "")
                and "DSH Chat UI" in edge.get("label", "")
                and "Bridge" in edge.get("label", "")
                and "Host" in edge.get("label", "")
                for edge in chat_edges
            )
            and any(
                edge.get("from") == "host"
                and edge.get("to") == "c"
                and "Chat 回复" in edge.get("label", "")
                and "DSH Chat UI" in edge.get("label", "")
                and "Bridge" in edge.get("label", "")
                and "Host" in edge.get("label", "")
                for edge in chat_edges
            ),
            "C sublabel names 真实 DSH Chat UI ↔ Local Bridge; both Chat arrows name DSH Chat UI, Bridge and the Host endpoint; no ca-mode.",
        )
    )
    checks.append(
        check(
            "AC-08",
            "Ordinary Chat and Agent execution are DSH-native and bypass ca-mode Host Half",
            "DSH 原生 Chat" in components["host"].get("sublabel", "")
            and "不经 ca-mode" in components["host"].get("sublabel", "")
            and not any(
                edge.get("from") in {"c", "host"} and edge.get("to") == "ca_mode"
                for edge in connections
            ),
            f"host sublabel: {components['host'].get('sublabel')}; no Chat edge targets ca_mode.",
        )
    )
    checks.append(
        check(
            "AC-09",
            "VS Code Workspace and DSH Session are not merged",
            "Workspace 独立 · 不与 DSH Session 合并"
            in components["vs_host"].get("tag", "")
            and "不并入 DSH Session" in components["vs_host"].get("sublabel", ""),
            f"vs_host sublabel: {components['vs_host'].get('sublabel')}; tag: {components['vs_host'].get('tag')}",
        )
    )
    ext_edges = [
        edge
        for edge in connections
        if "ext_dsh" in {edge.get("from"), edge.get("to")}
    ]
    checks.append(
        check(
            "AC-10",
            "External DSH is not discovered, connected, taken over, modified, or stopped by C",
            not ext_edges
            and "C 不发现 / 不连接 / 不接管 / 不修改 / 不停止"
            in components["ext_dsh"].get("sublabel", "")
            and "外部 DSH（不受 C 管理）"
            in [boundary["label"] for boundary in boundaries],
            f"ext_dsh connections={len(ext_edges)}; sublabel and boundary label match.",
        )
    )
    checks.append(
        check(
            "AC-11",
            "Controlled DSH instance still declares the two installed DSH Plugins",
            "已装 ca-mode / dsh-theme" in components["host"].get("sublabel", "")
            and all(
                any(
                    edge.get("from") == node_id and edge.get("to") == "host"
                    for edge in connections
                )
                for node_id in ("ca_mode", "dsh_theme")
            ),
            "host sublabel states 已装 ca-mode / dsh-theme; both Plugin nodes have a 运行于 edge to the controlled host.",
        )
    )
    checks.append(
        check(
            "AC-12",
            "C is shown as running in VS Code Host",
            "运行于 VS Code Host" in components["c"].get("tag", ""),
            f"c tag: {components['c'].get('tag')}",
        )
    )
    checks.append(
        check(
            "VIS-01",
            "Three core architecture features remain explicit after card reduction",
            len(cards) == 3
            and "独立演进" in all_text
            and "双宿主协同" in all_text
            and "全生命周期管理" in all_text,
            "Exactly three cards; the three core themes also appear in boundary/node wording.",
        )
    )

    result = {
        "subject": "SKILL Studio Next PPT architecture",
        "spec": "01-overall-product-architecture-ppt.json",
        "checks": checks,
        "passed": sum(item["status"] == "PASS" for item in checks),
        "total": len(checks),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0 if result["passed"] == result["total"] else 1


if __name__ == "__main__":
    raise SystemExit(main())

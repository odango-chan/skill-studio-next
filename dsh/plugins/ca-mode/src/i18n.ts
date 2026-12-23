/**
 * CA Mode client copy.
 *
 * This module owns the namespace passed to DSH's native locale service. The
 * renderer binds the same namespace through the official `t` seat, so slot
 * copy follows the active DSH locale without a second i18n runtime.
 */

/** The single locale namespace owned by this plugin. */
export const CA_MODE_LOCALE_NAMESPACE = "skillStudio.caMode";

/** English (also the fallback for every unsupported DSH locale). */
export const en = {
  "home.subtitle": "From Intent to Execution",
  "home.tagline": "Agentic Core · Skill Authoring · Execution Verification",
  "home.guide":
    "Describe your core network requirements…",
} as const;

/** Simplified Chinese. */
export const zh = {
  "home.subtitle": "从意图到执行",
  "home.tagline": "智能核心网 · 技能开发 · 执行验证",
  "home.guide": "描述你的核心网业务需求…",
} as const;

/** Complete dictionary key set owned by this namespace. */
export type CaModeLocaleKey = keyof typeof en;

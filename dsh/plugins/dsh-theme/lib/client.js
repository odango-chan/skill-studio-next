// GENERATED FILE - do not edit.
// Source: dsh/plugins/dsh-theme/src/{contract,managed,managed-runtime,client}.ts
// Regenerate with: pnpm run build:theme-plugin
window.__ModuleLoader__.load({
  id: "@skill-studio-next/dsh-theme",
  factory() {
    "use strict";
    var __modules = Object.create(null);
    var __cache = Object.create(null);
    __modules["./contract.js"] = function (module, exports) {
      "use strict";
      /**
       * DSH Theme contract — the single source of the SKILL Studio appearance for
       * DeepSeek Harness.
       *
       * Migrated from `odango-chan/dsh-skill-studio` (`vscode-extension/dsh-companion/
       * contract.cjs`, contract 2.0) and reduced to what an independently installed
       * DSH plugin needs. This module is pure TypeScript: no DOM, no Node built-ins,
       * no imports and no side effects, so the same definition can be consumed by the
       * browser plugin, the tests and (later) the C-line managed bridge.
       *
       * Ownership split (unchanged from the verified legacy contract):
       *
       *  - **DSH owns the base theme.** Surfaces, text, borders, semantic state
       *    colours and typography stay with the host. In standalone mode this plugin
       *    applies no context token at all.
       *  - **The theme owns the brand.** Brand and brand-owned neutral values are
       *    fixed SKILL Studio colours; they never follow the host's button/focus
       *    colours.
       *  - **High contrast wins.** Every rule carries `hc`/`ids` probes; when a
       *    sparse host omits them the rule degrades to a high-contrast semantic tone
       *    instead of falling back to the ordinary Light/Dark palette. The managed
       *    high-contrast path is preserved here for the C-line bridge; the standalone
       *    plugin only uses {@link standaloneOverrides}.
       *
       * Provenance: every rule, palette value and allow-list name below is asserted
       * against frozen legacy fixtures in `test/contract.test.ts`, so this is a port,
       * not a re-design.
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.HC_MANAGED_TOKENS = exports.MAPPED_TOKEN_NAMES = exports.DSH_TOKEN_NAMES = exports.TOKEN_RULES = exports.CONTEXT_RULES = exports.NEUTRAL_RULES = exports.BRAND_RULES = exports.FALLBACK_COLORS = exports.BRAND_PALETTE = exports.VERIFIED_DSH_VERSION = exports.THEME_LAYER_SOURCE = exports.CONTRACT_VERSION = void 0;
      exports.isCssColor = isCssColor;
      exports.pickColor = pickColor;
      exports.fallbackFor = fallbackFor;
      exports.highContrastFallbackTones = highContrastFallbackTones;
      exports.sanitizeExtraTokens = sanitizeExtraTokens;
      exports.resolveOverrides = resolveOverrides;
      exports.standaloneOverrides = standaloneOverrides;
      exports.isDarkColor = isDarkColor;
      exports.describe = describe;
      /** Version of this contract document. Bumped when the palette/rule model changes. */
      exports.CONTRACT_VERSION = "2.0";
      /**
       * `overrideTokens` layer source key. DSH recommends the dynamic package id, so
       * the layer names its own origin for inspection. The legacy `0.4.0` key
       * (`skill-studio-theme-bridge`) is deliberately not reused: the standalone
       * product is a new identity and has no installed base to stay compatible with.
       */
      exports.THEME_LAYER_SOURCE = "@skill-studio-next/dsh-theme";
      /** DSH release the token names were verified against. */
      exports.VERIFIED_DSH_VERSION = "0.2.2-rc.5";
      /**
       * SKILL Studio brand palette.
       *
       * Light values are the shipped 0.4.0 brand colours (`#0C8E7B` brand,
       * `#087E72` primary, `#056D64` hover, `#E5F6EF` selected, `#F0F6F4` light
       * interaction). Dark values are the shipped dark pair (`#2FB39C`, `#28A08B`,
       * `#1F3A35`, `#15171B`, `#1B1E24`). The derived neutrals are intentionally
       * near-neutral (a green-grey hint, not a green wash) so the brand reads through
       * the interactive accents instead of through every surface.
       */
      exports.BRAND_PALETTE = {
          light: {
              accent: "#0C8E7B",
              primary: "#087E72",
              hover: "#056D64",
              active: "#045A53",
              ink: "#0B7165",
              onColor: "#FFFFFF",
              selected: "#E5F6EF",
              subtle: "#F0F6F4",
              subtleHover: "#E3F1EC",
              module: "#F5F9F7",
              card: "#F7F9F8",
              cardHover: "#EFF4F2",
              selector: "#EDF3F0",
              bubble: "#F0F6F4",
              dimmed: "#C7E3DC",
              focus: "#31A795",
              link: "#087E72",
              floatingFill: "#FFFFFF",
              floatingHover: "#F0F6F4",
              hoverWash: "rgba(12, 142, 123, 0.08)",
              hoverWashAccent: "rgba(12, 142, 123, 0.16)",
              activeWash: "rgba(12, 142, 123, 0.14)",
              shimmer: "rgba(12, 142, 123, 0.38)",
              shimmerFaint: "#7FBFB3",
              neutralInline: "#EFF4F2",
              neutralPlaceholder: "#E6EDEA",
              neutralBlock: "#F3F6F5",
              neutralBlockBanner: "#EBF0EE",
              tile: "rgba(240, 246, 244, 0.6)",
              switchThumb: "#FFFFFF",
          },
          dark: {
              accent: "#2FB39C",
              primary: "#2FB39C",
              hover: "#28A08B",
              active: "#228C7A",
              ink: "#7FD9C4",
              onColor: "#0B1714",
              selected: "#1F3A35",
              subtle: "#1D2326",
              subtleHover: "#232D2A",
              module: "#1B1E24",
              card: "#1E2426",
              cardHover: "#242C2E",
              selector: "#262E31",
              bubble: "#1F3A35",
              dimmed: "#274740",
              focus: "#2FB39C",
              link: "#3FC9B0",
              floatingFill: "#23292B",
              floatingHover: "#2B3431",
              hoverWash: "rgba(47, 179, 156, 0.14)",
              hoverWashAccent: "rgba(47, 179, 156, 0.22)",
              activeWash: "rgba(47, 179, 156, 0.20)",
              shimmer: "rgba(47, 179, 156, 0.45)",
              shimmerFaint: "#2A7A6D",
              neutralInline: "#20262A",
              neutralPlaceholder: "#1A1F22",
              neutralBlock: "#1B1F23",
              neutralBlockBanner: "#171A1E",
              tile: "rgba(255, 255, 255, 0.05)",
              switchThumb: "#E6EBF2",
          },
      };
      /**
       * Fallback tones, used only when a probe colour id is unset. These mirror the
       * shipped SKILL Studio colour themes; they are not a second palette, only a
       * degradation path.
       */
      exports.FALLBACK_COLORS = {
          light: {
              canvas: "#FFFFFF",
              surface: "#FFFFFF",
              raised: "#F5F7F6",
              foreground: "#20314A",
              secondary: "#697E97",
              tertiary: "#8FA0B4",
              border: "#E1E7EF",
              accent: "#0C8E7B",
              onColor: "#FFFFFF",
          },
          dark: {
              canvas: "#15171B",
              surface: "#1B1E24",
              raised: "#22262E",
              foreground: "#E6EBF2",
              secondary: "#98A4B3",
              tertiary: "#7D8896",
              border: "#2C313A",
              accent: "#2FB39C",
              onColor: "#101815",
          },
      };
      /**
       * Brand rules: SKILL Studio owns these values. `brand` names a `BRAND_PALETTE`
       * key; `ids`/`hc` are the high-contrast fallbacks (and the managed values when a
       * high-contrast host must win over the brand).
       */
      exports.BRAND_RULES = [
          {
              token: "--dsw-alias-brand-primary",
              brand: "primary",
              ids: ["button.background", "activityBarBadge.background", "focusBorder"],
              hc: ["button.background", "focusBorder"],
              fallback: "accent",
          },
          {
              token: "--dsw-alias-brand-primary-invert",
              brand: "onColor",
              ids: ["button.foreground"],
              hc: ["button.foreground"],
              fallback: "onColor",
          },
          {
              token: "--dsw-alias-brand-primary-new-colorprimary-new-color",
              brand: "primary",
              ids: ["button.background"],
              hc: ["button.background"],
              fallback: "accent",
          },
          {
              token: "--dsw-alias-brand-text",
              brand: "ink",
              ids: ["button.background", "textLink.foreground"],
              hc: ["button.background"],
              fallback: "accent",
          },
          {
              token: "--dsw-alias-button-primary-fill",
              brand: "primary",
              ids: ["button.background"],
              hc: ["button.background"],
              fallback: "accent",
          },
          {
              token: "--dsw-alias-button-primary-hover",
              brand: "hover",
              ids: ["button.hoverBackground"],
              hc: ["button.hoverBackground"],
              fallback: "accent",
          },
          {
              token: "--dsw-alias-button-primary-dimmed",
              brand: "dimmed",
              ids: ["button.secondaryBackground"],
              hc: ["button.secondaryBackground"],
              fallback: "surface",
          },
          // DSH ships the composer's send button on the info fill; for SKILL Studio the
          // send button is the primary action, so the product accent owns it.
          {
              token: "--dsw-alias-button-info-fill",
              brand: "primary",
              ids: ["button.background"],
              hc: ["button.background"],
              fallback: "accent",
          },
          {
              token: "--dsw-alias-button-info-hover",
              brand: "hover",
              ids: ["button.hoverBackground"],
              hc: ["button.hoverBackground"],
              fallback: "accent",
          },
          // Focus, selection, links and product emphasis.
          {
              token: "--dsw-alias-border-selected",
              brand: "focus",
              ids: ["focusBorder"],
              hc: ["focusBorder"],
              fallback: "accent",
          },
          {
              token: "--dsw-alias-link",
              brand: "link",
              ids: ["textLink.foreground", "editorLink.activeForeground"],
              hc: ["textLink.foreground"],
              fallback: "accent",
          },
          {
              token: "--dsw-alias-state-business-primary",
              brand: "primary",
              ids: ["focusBorder", "editorInfo.foreground"],
              hc: ["focusBorder", "editorInfo.foreground"],
              fallback: "accent",
          },
          {
              token: "--dsw-alias-state-business-tertiary",
              brand: "selected",
              ids: ["editorInfo.foreground"],
              hc: ["editorWidget.background"],
              fallback: "raised",
          },
          // Agent "thinking" emphasis.
          {
              token: "--dsw-alias-label-deep-diving",
              brand: "primary",
              ids: ["foreground"],
              hc: ["foreground"],
              fallback: "foreground",
          },
          {
              token: "--dsw-alias-label-deep-diving-shimmer",
              brand: "shimmerFaint",
              ids: ["foreground"],
              hc: ["foreground"],
              fallback: "secondary",
          },
          {
              token: "--dsw-alias-label-shimmer",
              brand: "shimmer",
              ids: ["foreground"],
              hc: ["foreground"],
              fallback: "foreground",
          },
          // Brand-related product surfaces.
          {
              token: "--dsw-specific-bubble-highlight",
              brand: "selected",
              ids: ["list.activeSelectionBackground"],
              hc: ["list.activeSelectionBackground"],
              fallback: "raised",
          },
          {
              token: "--dsw-specific-sidebar-nav-item-active-accent",
              brand: "selected",
              ids: ["list.activeSelectionBackground"],
              hc: ["list.activeSelectionBackground"],
              fallback: "raised",
          },
          {
              token: "--dsw-specific-sidebar-right-flash",
              brand: "primary",
              ids: ["activityBarBadge.background"],
              hc: ["activityBarBadge.background"],
              fallback: "accent",
          },
      ];
      /**
       * Brand-owned neutrals: fixed values that replace DSH's bluish defaults (the
       * "blue-grey" leftovers) without depending on the host. In managed mode they
       * hold across every host theme; in high contrast they defer to the host.
       */
      exports.NEUTRAL_RULES = [
          // The preview badge and other "bluish" labels read brand ink, not navy.
          {
              token: "--dsw-alias-label-primary-bluish",
              neutral: "ink",
              ids: ["foreground"],
              hc: ["foreground"],
              fallback: "foreground",
          },
          // User message bubble must separate from the canvas in light and dark.
          {
              token: "--dsw-specific-bubble",
              neutral: "bubble",
              ids: ["list.inactiveSelectionBackground", "editorWidget.background"],
              hc: ["editorWidget.background"],
              fallback: "raised",
          },
          // Toolbar / secondary buttons.
          {
              token: "--dsw-alias-button-tool-bar-fill",
              neutral: "subtle",
              ids: ["button.secondaryBackground", "editorWidget.background"],
              hc: ["button.secondaryBackground"],
              fallback: "surface",
          },
          {
              token: "--dsw-alias-button-tool-bar-hover",
              neutral: "subtleHover",
              ids: ["toolbar.hoverBackground", "list.hoverBackground"],
              hc: ["toolbar.hoverBackground"],
              fallback: "raised",
          },
          // Floating and ghost controls over content.
          {
              token: "--dsw-alias-button-floating-fill",
              neutral: "floatingFill",
              ids: ["editorWidget.background"],
              hc: ["editorWidget.background"],
              fallback: "canvas",
          },
          {
              token: "--dsw-alias-button-floating-hover",
              neutral: "floatingHover",
              ids: ["list.hoverBackground"],
              hc: ["list.hoverBackground"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-button-ghost-active-fill",
              neutral: "subtle",
              ids: ["list.activeSelectionBackground"],
              hc: ["list.activeSelectionBackground"],
              fallback: "surface",
          },
          {
              token: "--dsw-alias-button-ghost-active-hover",
              neutral: "subtleHover",
              ids: ["list.hoverBackground"],
              hc: ["list.hoverBackground"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-button-ghost-active-border",
              neutral: "focus",
              ids: ["focusBorder"],
              hc: ["focusBorder"],
              fallback: "accent",
          },
          // Cards and modules.
          {
              token: "--dsw-alias-card-fill",
              neutral: "card",
              ids: ["editorWidget.background"],
              hc: ["editorWidget.background"],
              fallback: "surface",
          },
          {
              token: "--dsw-alias-card-fill-hover",
              neutral: "cardHover",
              ids: ["list.hoverBackground"],
              hc: ["list.hoverBackground"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-card-tile-fill",
              neutral: "tile",
              ids: ["editorWidget.background"],
              hc: ["editorWidget.background"],
              fallback: "surface",
          },
          {
              token: "--dsw-alias-bg-module-platform",
              neutral: "module",
              ids: ["editorWidget.background"],
              hc: ["editorWidget.background"],
              fallback: "surface",
          },
          {
              token: "--dsw-specific-selector",
              neutral: "selector",
              ids: ["dropdown.background", "input.background"],
              hc: ["dropdown.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-specific-tip",
              neutral: "subtle",
              ids: ["editorWidget.background"],
              hc: ["editorWidget.background"],
              fallback: "surface",
          },
          {
              token: "--dsw-specific-sidebar-nav-item-active",
              neutral: "subtle",
              ids: ["list.inactiveSelectionBackground"],
              hc: ["list.activeSelectionBackground"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-switch-thumb",
              neutral: "switchThumb",
              ids: ["button.foreground"],
              hc: ["button.foreground"],
              fallback: "onColor",
          },
          // Interactive washes: brand-tinted instead of DSH's navy-tinted black.
          {
              token: "--dsw-alias-interactive-bg-hover",
              neutral: "hoverWash",
              ids: ["list.hoverBackground"],
              hc: ["list.hoverBackground"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-interactive-bg-hover-accent",
              neutral: "hoverWashAccent",
              ids: ["list.hoverBackground"],
              hc: ["list.hoverBackground"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-interactive-bg-active",
              neutral: "activeWash",
              ids: ["list.activeSelectionBackground"],
              hc: ["list.activeSelectionBackground"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-interactive-bg-hover-solid",
              neutral: "subtle",
              ids: ["list.hoverBackground"],
              hc: ["list.hoverBackground"],
              fallback: "raised",
          },
          // Markdown chrome owned by the product (neutral, never a blue or green wash).
          {
              token: "--dsw-alias-markdown-inline-code",
              neutral: "neutralInline",
              ids: ["editor.background"],
              hc: ["editor.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-markdown-placeholder",
              neutral: "neutralPlaceholder",
              ids: ["editor.background"],
              hc: ["editor.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-markdown-tag",
              neutral: "subtle",
              ids: ["editorWidget.background"],
              hc: ["editorWidget.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-markdown-code-segment-selected",
              neutral: "floatingFill",
              ids: ["editorWidget.background"],
              hc: ["editorWidget.background"],
              fallback: "surface",
          },
          {
              token: "--dsw-alias-markdown-code-segment-unselected",
              neutral: "neutralBlock",
              ids: ["editorGroupHeader.tabsBackground", "editorWidget.background"],
              hc: ["editorGroupHeader.tabsBackground"],
              fallback: "raised",
          },
      ];
      /**
       * Context rules: values the host owns. In managed mode they follow the resolved
       * host colours; in standalone mode they are not applied at all, so DSH's own
       * base palette stays in charge. Preserved for the C-line managed bridge.
       */
      exports.CONTEXT_RULES = [
          {
              token: "--dsw-alias-bg-base",
              ids: ["editor.background"],
              hc: ["editor.background"],
              fallback: "canvas",
          },
          {
              token: "--dsw-alias-bg-layer-1",
              ids: ["sideBar.background"],
              hc: ["sideBar.background"],
              fallback: "surface",
          },
          {
              token: "--dsw-alias-bg-layer-2",
              ids: ["editorWidget.background", "sideBar.background"],
              hc: ["editorWidget.background"],
              fallback: "surface",
          },
          {
              token: "--dsw-alias-bg-layer-3",
              ids: ["editorHoverWidget.background", "editorWidget.background"],
              hc: ["editorHoverWidget.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-bg-overlay",
              ids: ["notifications.background", "editorWidget.background"],
              hc: ["notifications.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-bg-skeleton",
              ids: ["editorWidget.background"],
              hc: ["editorWidget.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-border-l1",
              ids: ["panel.border", "sideBar.border"],
              hc: ["contrastBorder", "panel.border"],
              fallback: "border",
          },
          {
              token: "--dsw-alias-border-l2",
              ids: ["sideBar.border", "panel.border"],
              hc: ["contrastBorder", "panel.border"],
              fallback: "border",
          },
          {
              token: "--dsw-alias-border-l2-darkmode-thin",
              ids: ["sideBar.border", "panel.border"],
              hc: ["contrastBorder", "panel.border"],
              fallback: "border",
          },
          {
              token: "--dsw-alias-border-l3",
              ids: ["editorGroup.border", "panel.border"],
              hc: ["contrastBorder", "editorGroup.border"],
              fallback: "border",
          },
          {
              token: "--dsw-alias-border-l4",
              ids: ["editorWidget.border", "panel.border"],
              hc: ["contrastBorder", "editorWidget.border"],
              fallback: "border",
          },
          {
              token: "--dsw-alias-label-primary",
              ids: ["foreground", "editor.foreground"],
              hc: ["foreground"],
              fallback: "foreground",
          },
          {
              token: "--dsw-alias-label-primary-dimmed",
              ids: ["foreground", "editor.foreground"],
              hc: ["foreground"],
              fallback: "foreground",
          },
          {
              token: "--dsw-alias-label-primary-foreground",
              ids: ["button.foreground", "editor.background"],
              hc: ["button.foreground"],
              fallback: "onColor",
          },
          {
              token: "--dsw-alias-label-primary-inverted",
              ids: ["editor.background", "sideBar.background"],
              hc: ["editor.background"],
              fallback: "canvas",
          },
          {
              token: "--dsw-alias-label-secondary",
              ids: ["descriptionForeground", "foreground"],
              hc: ["foreground"],
              fallback: "secondary",
          },
          {
              token: "--dsw-alias-label-tertiary",
              ids: ["disabledForeground", "descriptionForeground"],
              hc: ["descriptionForeground"],
              fallback: "tertiary",
          },
          {
              token: "--dsw-alias-label-caption",
              ids: ["descriptionForeground", "foreground"],
              hc: ["descriptionForeground"],
              fallback: "tertiary",
          },
          {
              token: "--dsw-alias-label-dimmed",
              ids: ["disabledForeground", "descriptionForeground"],
              hc: ["disabledForeground"],
              fallback: "tertiary",
          },
          {
              token: "--dsw-alias-label-on-color",
              ids: ["button.foreground", "editor.background"],
              hc: ["button.foreground"],
              fallback: "onColor",
          },
          // Semantic state colours stay semantic (host-owned).
          {
              token: "--dsw-alias-state-error-primary",
              ids: ["errorForeground", "editorError.foreground"],
              hc: ["errorForeground"],
              fallback: "foreground",
          },
          // A success colour has no interactive meaning: when a high-contrast theme omits
          // every success probe it degrades to the contrast TEXT tone, not the focus
          // accent (which would paint "success" in the focus orange of HC themes).
          {
              token: "--dsw-alias-state-success-primary",
              ids: ["gitDecoration.addedResourceForeground", "terminal.ansiGreen"],
              hc: ["gitDecoration.addedResourceForeground"],
              fallback: "accent",
              hcFallback: "foreground",
          },
          {
              token: "--dsw-alias-state-warn-primary",
              ids: ["editorWarning.foreground", "list.warningForeground"],
              hc: ["editorWarning.foreground"],
              fallback: "foreground",
          },
          {
              token: "--dsw-alias-state-warn-label",
              ids: ["editorWarning.foreground", "list.warningForeground"],
              hc: ["editorWarning.foreground"],
              fallback: "foreground",
          },
          {
              token: "--dsw-alias-state-idle-primary",
              ids: ["disabledForeground", "descriptionForeground"],
              hc: ["disabledForeground"],
              fallback: "tertiary",
          },
          // Markdown/code: neutral, clean surfaces from the host theme.
          {
              token: "--dsw-alias-markdown-code-block",
              ids: ["textCodeBlock.background", "editorWidget.background"],
              hc: ["textCodeBlock.background", "editor.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-markdown-code-block-banner",
              ids: ["editorGroupHeader.tabsBackground", "editorWidget.background"],
              hc: ["editorGroupHeader.tabsBackground"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-markdown-citation",
              ids: ["editorWidget.background", "editor.background"],
              hc: ["editorWidget.background"],
              fallback: "raised",
          },
          // Menus, dropdowns, popups, tooltips.
          {
              token: "--dsw-alias-menu-group-header-fill",
              ids: ["menu.background", "editorWidget.background"],
              hc: ["menu.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-menu-icon",
              ids: ["foreground", "menu.foreground"],
              hc: ["foreground"],
              fallback: "foreground",
          },
          {
              token: "--dsw-alias-tooltip-bg",
              ids: ["editorHoverWidget.background", "editorWidget.background"],
              hc: ["editorHoverWidget.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-alias-tooltip-label",
              ids: ["editorHoverWidget.foreground", "foreground"],
              hc: ["editorHoverWidget.foreground"],
              fallback: "foreground",
          },
          {
              token: "--dsw-specific-menu",
              ids: ["menu.background", "editorWidget.background"],
              hc: ["menu.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-menu-surface-fill",
              ids: ["menu.background", "editorWidget.background"],
              hc: ["menu.background"],
              fallback: "raised",
          },
          {
              token: "--dsw-specific-input-major",
              ids: ["input.background", "editorWidget.background"],
              hc: ["input.background"],
              fallback: "surface",
          },
          {
              token: "--dsw-specific-sidebar-fill",
              ids: ["sideBar.background"],
              hc: ["sideBar.background"],
              fallback: "surface",
          },
          // Document preview (the native Preview tab / document surface).
          {
              token: "--dsw-alias-bg-document-preview",
              ids: ["editorWidget.background", "editor.background"],
              hc: ["editor.background"],
              fallback: "surface",
          },
          {
              token: "--dsw-alias-label-document-preview",
              ids: ["descriptionForeground", "foreground"],
              hc: ["foreground"],
              fallback: "secondary",
          },
          {
              token: "--dsw-alias-bg-document-selection",
              ids: ["editor.selectionBackground"],
              hc: ["editor.selectionBackground"],
              fallback: "raised",
          },
          // Scrollbars: the real DSH 0.2.2-rc.5 names (the pre-0.4.0 mapping targeted
          // nonexistent `scrollbar-thumb-*` tokens and was silently inert).
          {
              token: "--dsw-alias-scrollbar-bg-l1",
              ids: ["scrollbarSlider.background"],
              hc: ["scrollbarSlider.background"],
              fallback: "border",
          },
          {
              token: "--dsw-alias-scrollbar-bg-l2",
              ids: ["scrollbarSlider.background"],
              hc: ["scrollbarSlider.background"],
              fallback: "border",
          },
          {
              token: "--dsw-alias-scrollbar-hover-l1",
              ids: ["scrollbarSlider.hoverBackground", "scrollbarSlider.background"],
              hc: ["scrollbarSlider.hoverBackground"],
              fallback: "border",
          },
          {
              token: "--dsw-alias-scrollbar-hover-l2",
              ids: ["scrollbarSlider.hoverBackground", "scrollbarSlider.background"],
              hc: ["scrollbarSlider.hoverBackground"],
              fallback: "border",
          },
      ];
      /** All token rules, brand first so a later duplicate would win predictably. */
      exports.TOKEN_RULES = [
          ...exports.BRAND_RULES,
          ...exports.NEUTRAL_RULES,
          ...exports.CONTEXT_RULES,
      ];
      /**
       * Every token name DSH 0.2.2-rc.5 actually defines (extracted from
       * `@deepseek-ai/dsh-client-ui-theme/src/styles/design-platform.css`; the
       * verified legacy evidence file is `docs/evidence/theme/dsh-0.2.2-rc.5-tokens.json`).
       *
       * `overrideTokens` does not validate names, so this allow-list is the real
       * safety net: a name outside it is a typo or a token from another DSH version.
       * `--dsw-static-*` is the raw palette and is deliberately absent.
       */
      exports.DSH_TOKEN_NAMES = [
          "--dsw-alias-bg-base",
          "--dsw-alias-bg-document-preview",
          "--dsw-alias-bg-document-selection",
          "--dsw-alias-bg-layer-1",
          "--dsw-alias-bg-layer-2",
          "--dsw-alias-bg-layer-3",
          "--dsw-alias-bg-mask-1",
          "--dsw-alias-bg-mask-2",
          "--dsw-alias-bg-mask-3",
          "--dsw-alias-bg-mask-drop",
          "--dsw-alias-bg-mask-photo",
          "--dsw-alias-bg-module-platform",
          "--dsw-alias-bg-multi-select",
          "--dsw-alias-bg-overlay",
          "--dsw-alias-bg-skeleton",
          "--dsw-alias-border-inverted",
          "--dsw-alias-border-inverted2",
          "--dsw-alias-border-l1",
          "--dsw-alias-border-l2",
          "--dsw-alias-border-l2-darkmode-thin",
          "--dsw-alias-border-l3",
          "--dsw-alias-border-l4",
          "--dsw-alias-border-selected",
          "--dsw-alias-brand-primary",
          "--dsw-alias-brand-primary-invert",
          "--dsw-alias-brand-primary-new-colorprimary-new-color",
          "--dsw-alias-brand-text",
          "--dsw-alias-button-contrast-fill",
          "--dsw-alias-button-elevated-fill",
          "--dsw-alias-button-floating-fill",
          "--dsw-alias-button-floating-hover",
          "--dsw-alias-button-ghost-active-border",
          "--dsw-alias-button-ghost-active-fill",
          "--dsw-alias-button-ghost-active-hover",
          "--dsw-alias-button-info-fill",
          "--dsw-alias-button-info-hover",
          "--dsw-alias-button-primary-dimmed",
          "--dsw-alias-button-primary-fill",
          "--dsw-alias-button-primary-hover",
          "--dsw-alias-button-tool-bar-fill",
          "--dsw-alias-button-tool-bar-fill-invisible",
          "--dsw-alias-button-tool-bar-hover",
          "--dsw-alias-card-fill",
          "--dsw-alias-card-fill-hover",
          "--dsw-alias-card-tile-fill",
          "--dsw-alias-chart-messages",
          "--dsw-alias-chart-system",
          "--dsw-alias-chart-tools",
          "--dsw-alias-code-diff-added",
          "--dsw-alias-code-diff-deleted",
          "--dsw-alias-file-diff-added-bg",
          "--dsw-alias-file-diff-added-gutter",
          "--dsw-alias-file-diff-added-marker",
          "--dsw-alias-file-diff-deleted-bg",
          "--dsw-alias-file-diff-deleted-gutter",
          "--dsw-alias-file-diff-deleted-marker",
          "--dsw-alias-hovercard-bg",
          "--dsw-alias-hovercard-label-primary",
          "--dsw-alias-hovercard-label-secondary",
          "--dsw-alias-hovercard-label-tertiary",
          "--dsw-alias-hovercard-state-done",
          "--dsw-alias-hovercard-state-error",
          "--dsw-alias-illustration-background",
          "--dsw-alias-illustration-backing",
          "--dsw-alias-illustration-detail",
          "--dsw-alias-illustration-inset",
          "--dsw-alias-illustration-shadow",
          "--dsw-alias-illustration-surface",
          "--dsw-alias-interactive-bg-active",
          "--dsw-alias-interactive-bg-hover",
          "--dsw-alias-interactive-bg-hover-accent",
          "--dsw-alias-interactive-bg-hover-danger",
          "--dsw-alias-interactive-bg-hover-solid",
          "--dsw-alias-json-tree-hover",
          "--dsw-alias-json-tree-icon",
          "--dsw-alias-json-tree-keyword",
          "--dsw-alias-json-tree-number",
          "--dsw-alias-json-tree-property",
          "--dsw-alias-json-tree-punctuation",
          "--dsw-alias-json-tree-string",
          "--dsw-alias-label-caption",
          "--dsw-alias-label-deep-diving",
          "--dsw-alias-label-deep-diving-shimmer",
          "--dsw-alias-label-dimmed",
          "--dsw-alias-label-document-preview",
          "--dsw-alias-label-on-color",
          "--dsw-alias-label-primary",
          "--dsw-alias-label-primary-bluish",
          "--dsw-alias-label-primary-dimmed",
          "--dsw-alias-label-primary-foreground",
          "--dsw-alias-label-primary-inverted",
          "--dsw-alias-label-secondary",
          "--dsw-alias-label-shimmer",
          "--dsw-alias-label-tertiary",
          "--dsw-alias-link",
          "--dsw-alias-markdown-citation",
          "--dsw-alias-markdown-code-block",
          "--dsw-alias-markdown-code-block-banner",
          "--dsw-alias-markdown-code-segment-selected",
          "--dsw-alias-markdown-code-segment-unselected",
          "--dsw-alias-markdown-inline-code",
          "--dsw-alias-markdown-placeholder",
          "--dsw-alias-markdown-tag",
          "--dsw-alias-menu-group-header-fill",
          "--dsw-alias-menu-icon",
          "--dsw-alias-scrollbar-bg-l1",
          "--dsw-alias-scrollbar-bg-l2",
          "--dsw-alias-scrollbar-hover-l1",
          "--dsw-alias-scrollbar-hover-l2",
          "--dsw-alias-state-business-primary",
          "--dsw-alias-state-business-tertiary",
          "--dsw-alias-state-done-primary",
          "--dsw-alias-state-error-primary",
          "--dsw-alias-state-error-secondary",
          "--dsw-alias-state-idle-primary",
          "--dsw-alias-state-success-primary",
          "--dsw-alias-state-success-secondary",
          "--dsw-alias-state-success-tertiary",
          "--dsw-alias-state-warn-label",
          "--dsw-alias-state-warn-primary",
          "--dsw-alias-state-warn-secondary",
          "--dsw-alias-state-warn-tertiary",
          "--dsw-alias-switch-thumb",
          "--dsw-alias-toast-action",
          "--dsw-alias-toast-bg",
          "--dsw-alias-toast-label",
          "--dsw-alias-tooltip-bg",
          "--dsw-alias-tooltip-key-bg",
          "--dsw-alias-tooltip-label",
          "--dsw-alias-trajectory-accent",
          "--dsw-alias-turn-trigger-bg",
          "--dsw-alias-turn-trigger-bg-hover",
          "--dsw-menu-surface-fill",
          "--dsw-specific-bubble",
          "--dsw-specific-bubble-highlight",
          "--dsw-specific-file-upload-track",
          "--dsw-specific-guide-hero",
          "--dsw-specific-input-major",
          "--dsw-specific-login-input",
          "--dsw-specific-menu",
          "--dsw-specific-selector",
          "--dsw-specific-sidebar-fill",
          "--dsw-specific-sidebar-glass-collapsed-fill",
          "--dsw-specific-sidebar-glass-collapsed-hover",
          "--dsw-specific-sidebar-glass-fill",
          "--dsw-specific-sidebar-glass-hover",
          "--dsw-specific-sidebar-nav-item-active",
          "--dsw-specific-sidebar-nav-item-active-accent",
          "--dsw-specific-sidebar-right-flash",
          "--dsw-specific-sidebar-tint",
          "--dsw-specific-sidebar-wash-bottom",
          "--dsw-specific-sidebar-wash-bottom-clear",
          "--dsw-specific-sidebar-wash-top",
          "--dsw-specific-sidebar-wash-top-clear",
          "--dsw-specific-tip",
      ];
      const DSH_TOKEN_SET = new Set(exports.DSH_TOKEN_NAMES);
      /** Tokens this contract maps (a subset of the verified names). */
      exports.MAPPED_TOKEN_NAMES = exports.TOKEN_RULES.map((rule) => rule.token);
      /**
       * Tokens a high-contrast rule owns. Every mapped token is high-contrast managed:
       * in a high-contrast host the rule's `hc`/`ids` resolution (or its
       * high-contrast semantic fallback) is the final authority, so `extraTokens` may
       * not override it. Tokens outside this set remain user-extensible in HC.
       */
      exports.HC_MANAGED_TOKENS = new Set(exports.MAPPED_TOKEN_NAMES);
      /** Extra-token names must be a DSH alias/specific token; nothing else is legal. */
      const EXTRA_TOKEN_PATTERN = /^--dsw-(?:alias|specific)-[a-z0-9-]+$/u;
      /** Conservative CSS colour literal: hex, rgb()/hsl() functions, or transparent. */
      const COLOR_PATTERN = /^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla)\(\s*[-+0-9.%,\s/]+\)|transparent)$/iu;
      /** Characters that could escape a CSS declaration if written into a value. */
      const UNSAFE_COLOR_CHARS = /[;{}<>"'\\]/u;
      /** Whether a string contains an ASCII control character (never a valid colour). */
      function hasControlCharacter(value) {
          for (let index = 0; index < value.length; index += 1) {
              const code = value.charCodeAt(index);
              if (code < 0x20 || code === 0x7f)
                  return true;
          }
          return false;
      }
      /**
       * Whether a value is a safe CSS colour literal for an override value.
       *
       * `overrideTokens` writes the value into a CSS custom property, so anything that
       * could escape a declaration (`;`, `}`, `url(`, quotes) is refused outright.
       */
      function isCssColor(value) {
          if (typeof value !== "string")
              return false;
          const trimmed = value.trim();
          if (trimmed === "" || trimmed.length > 96)
              return false;
          if (UNSAFE_COLOR_CHARS.test(trimmed) || hasControlCharacter(trimmed))
              return false;
          return COLOR_PATTERN.test(trimmed);
      }
      /** Tone lookup used only when a probe id is unset. */
      function toneColor(tone, palette) {
          return palette[tone];
      }
      /**
       * Pick the first non-empty value from a probe map.
       */
      function pickColor(colors, ids, fallback) {
          for (const id of ids) {
              const value = colors[id];
              if (typeof value === "string" && value.trim() !== "") {
                  const trimmed = value.trim();
                  if (isCssColor(trimmed))
                      return trimmed;
              }
          }
          return fallback;
      }
      /** The static fallback pair for one theme kind. */
      function fallbackFor(dark) {
          return dark ? exports.FALLBACK_COLORS.dark : exports.FALLBACK_COLORS.light;
      }
      /** One resolved `{ light, dark }` pair from a fixed palette value. */
      function palettePair(key) {
          return { light: exports.BRAND_PALETTE.light[key], dark: exports.BRAND_PALETTE.dark[key] };
      }
      /** The first valid colour among `ids`, or null when the host supplied none. */
      function pickColorOrNull(colors, ids) {
          for (const id of ids) {
              const value = colors[id];
              if (typeof value === "string" && value.trim() !== "") {
                  const trimmed = value.trim();
                  if (isCssColor(trimmed))
                      return trimmed;
              }
          }
          return null;
      }
      /**
       * High-contrast semantic fallback tones.
       *
       * Only used when a sparse/custom high-contrast theme omits every probe id of a
       * rule. The tones are derived from the host's own contrast colours so the result
       * keeps the accessibility intent instead of falling back to the ordinary
       * Light/Dark palette (which previously reintroduced low-contrast brand and
       * surface values):
       *
       *  - text tones use the host's maximum-contrast text colour;
       *  - `border` uses the host's contrast border;
       *  - `accent` uses the host's focus/contrast border, never the brand accent;
       *  - surfaces use the host's editor background.
       *
       * `contrastForeground` is kept as the first candidate for hosts that expose it;
       * VS Code 1.149.0 does not define that color id, so real high-contrast themes
       * resolve through `foreground`/`editor.foreground`. A missing scheme is
       * completed with the scheme-safe #fff/#000 pair.
       */
      function highContrastFallbackTones(colors, dark) {
          const schemeText = dark ? "#FFFFFF" : "#000000";
          const schemeCanvas = dark ? "#000000" : "#FFFFFF";
          const foreground = pickColor(colors, ["contrastForeground", "foreground", "editor.foreground"], schemeText);
          const border = pickColor(colors, ["contrastBorder", "contrastActiveBorder", "focusBorder", "panel.border"], foreground);
          const canvas = pickColor(colors, ["editor.background"], schemeCanvas);
          const accent = pickColor(colors, ["focusBorder", "contrastActiveBorder", "contrastBorder"], foreground);
          return {
              canvas,
              surface: canvas,
              raised: canvas,
              foreground,
              secondary: foreground,
              tertiary: foreground,
              border,
              accent,
              onColor: foreground,
          };
      }
      /** Resolve one rule against a host context. */
      function resolveRule(rule, context) {
          const brandKey = rule.brand ?? rule.neutral;
          if (brandKey !== undefined && context.highContrast !== true) {
              return { pair: palettePair(brandKey), source: rule.brand !== undefined ? "brand" : "neutral" };
          }
          const colors = context.colors;
          if (context.highContrast === true) {
              // High contrast: the host's own contrast colours always win; the brand pair
              // is never forced. A missing probe id must not silently fall through to the
              // ordinary Light/Dark palette, so it degrades to a high-contrast semantic
              // tone and is reported as `hc-fallback`.
              const value = pickColorOrNull(colors, [...(rule.hc ?? []), ...(rule.ids ?? [])]);
              if (value !== null)
                  return { pair: { light: value, dark: value }, source: "context" };
              const tones = context.hcFallback ?? highContrastFallbackTones(colors, false);
              const tone = rule.hcFallback ?? rule.fallback;
              const fallbackValue = tones[tone] ?? tones.foreground;
              return { pair: { light: fallbackValue, dark: fallbackValue }, source: "hc-fallback" };
          }
          // Normal Light/Dark context rule: follow the host, degrade to the static tone.
          const value = pickColor(colors, rule.ids ?? [], toneColor(rule.fallback, context.fallback));
          return { pair: { light: value, dark: value }, source: "context" };
      }
      /**
       * Validate and copy one extra-token map supplied by a user.
       *
       * Precedence: in the ordinary Light/Dark path extra tokens are applied **after**
       * the brand and context defaults, so a configured token wins. In high contrast
       * they are applied only to tokens no high-contrast rule manages (see
       * {@link HC_MANAGED_TOKENS}); accessibility is the higher priority, so a
       * configured value cannot repaint a managed brand/border/surface token.
       */
      function sanitizeExtraTokens(extraTokens) {
          const tokens = {};
          const rejected = [];
          const unknown = [];
          if (extraTokens === null || typeof extraTokens !== "object")
              return { tokens, rejected, unknown };
          for (const [name, pair] of Object.entries(extraTokens)) {
              if (!EXTRA_TOKEN_PATTERN.test(name)) {
                  rejected.push(name);
                  continue;
              }
              if (!DSH_TOKEN_SET.has(name)) {
                  unknown.push(name);
                  rejected.push(name);
                  continue;
              }
              if (pair === null || typeof pair !== "object") {
                  rejected.push(name);
                  continue;
              }
              if (!isCssColor(pair.light) || !isCssColor(pair.dark)) {
                  rejected.push(name);
                  continue;
              }
              tokens[name] = { light: pair.light.trim(), dark: pair.dark.trim() };
          }
          return { tokens, rejected, unknown };
      }
      /**
       * Build the full override layer for a managed (host-driven) appearance.
       *
       * Precedence, final and documented:
       *  1. High contrast (accessibility) owns every token a high-contrast rule
       *     manages; its resolution or high-contrast semantic fallback decides.
       *  2. In the ordinary path, brand/neutral rules and context rules resolve from
       *     the fixed palette / the host's resolved colours.
       *  3. `extraTokens` applies last and wins for ordinary tokens. In high contrast
       *     it only extends tokens no high-contrast rule manages; an entry that would
       *     override a managed token is reported as suppressed instead of applied.
       *
       * Standalone mode does not call this function; it is preserved (and tested) for
       * the C-line managed bridge.
       */
      function resolveOverrides(options = {}) {
          const highContrast = options.highContrast === true;
          const colors = options.colors ?? {};
          const dark = typeof options.dark === "boolean"
              ? options.dark
              : isDarkColor(pickColor(colors, ["editor.background"], exports.FALLBACK_COLORS.light.canvas));
          const fallback = fallbackFor(dark);
          const hcFallback = highContrast ? highContrastFallbackTones(colors, dark) : null;
          const tokens = {};
          const sources = { brand: 0, neutral: 0, context: 0, hcFallback: 0 };
          const fallbackTokens = [];
          for (const rule of exports.TOKEN_RULES) {
              const { pair, source } = resolveRule(rule, { highContrast, colors, fallback, hcFallback });
              tokens[rule.token] = pair;
              if (source === "hc-fallback") {
                  sources.hcFallback += 1;
                  fallbackTokens.push(rule.token);
              }
              else {
                  sources[source] += 1;
              }
          }
          const extra = sanitizeExtraTokens(options.extraTokens ?? {});
          let applied = 0;
          const suppressedByHighContrast = [];
          for (const [name, pair] of Object.entries(extra.tokens)) {
              if (highContrast && exports.HC_MANAGED_TOKENS.has(name)) {
                  suppressedByHighContrast.push(name);
                  continue;
              }
              tokens[name] = pair;
              applied += 1;
          }
          // Diagnostics for the sparse/custom high-contrast case: which probe ids the
          // host omitted, and which tokens therefore used a semantic fallback. The
          // fallback is a safe degradation, not a claim that contrast was verified.
          let highContrastReport = null;
          if (highContrast) {
              const probeIds = new Set();
              for (const rule of exports.TOKEN_RULES) {
                  for (const id of [...rule.hc, ...rule.ids])
                      probeIds.add(id);
              }
              const missingProbeIds = [...probeIds].filter((id) => {
                  const value = colors[id];
                  return !(typeof value === "string" && value.trim() !== "" && isCssColor(value.trim()));
              });
              highContrastReport = {
                  fallback: { used: fallbackTokens.length, tokens: fallbackTokens },
                  missingProbeIds,
                  managedTokens: exports.HC_MANAGED_TOKENS.size,
              };
          }
          return {
              tokens,
              sources,
              extra: { applied, rejected: extra.rejected, unknown: extra.unknown, suppressedByHighContrast },
              highContrast: highContrastReport,
          };
      }
      /**
       * The standalone default layer: brand + brand-owned neutrals only.
       *
       * Plain DSH has no host editor context, so context rules are deliberately
       * absent and DSH's own base palette (surfaces, text, semantic state colours)
       * stays in charge; only the SKILL Studio brand identity is layered on top. The
       * returned pairs carry both schemes, so DSH's own light/dark switch keeps
       * working without re-application.
       */
      function standaloneOverrides() {
          const tokens = {};
          for (const rule of exports.TOKEN_RULES) {
              const key = rule.brand ?? rule.neutral;
              if (key === undefined)
                  continue;
              tokens[rule.token] = palettePair(key);
          }
          return tokens;
      }
      /** Determine whether a CSS colour is dark (used for fallback selection only). */
      function isDarkColor(value) {
          if (typeof value !== "string")
              return false;
          const trimmed = value.trim();
          const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/iu.exec(trimmed);
          let rgb = null;
          if (hex !== null) {
              const body = hex[1] ?? "";
              const expanded = body.length === 3
                  ? body
                      .split("")
                      .map((c) => c + c)
                      .join("")
                  : body;
              rgb = [0, 2, 4].map((offset) => Number.parseInt(expanded.slice(offset, offset + 2), 16));
          }
          else {
              const fn = /^rgba?\(\s*([0-9.]+)[\s,]+([0-9.]+)[\s,]+([0-9.]+)/iu.exec(trimmed);
              if (fn !== null)
                  rgb = [Number(fn[1]), Number(fn[2]), Number(fn[3])];
          }
          if (rgb === null || rgb.some((channel) => !Number.isFinite(channel)))
              return false;
          const [red = 0, green = 0, blue = 0] = rgb;
          return 0.2126 * red + 0.7152 * green + 0.0722 * blue < 128;
      }
      /** Export the contract as JSON-safe data (no functions). */
      function describe() {
          return {
              contractVersion: exports.CONTRACT_VERSION,
              verifiedDshVersion: exports.VERIFIED_DSH_VERSION,
              layerSource: exports.THEME_LAYER_SOURCE,
              tokenMap: exports.TOKEN_RULES.map((rule) => ({ ...rule })),
              brand: {
                  light: { ...exports.BRAND_PALETTE.light },
                  dark: { ...exports.BRAND_PALETTE.dark },
              },
              fallbacks: {
                  light: { ...exports.FALLBACK_COLORS.light },
                  dark: { ...exports.FALLBACK_COLORS.dark },
              },
              allowedTokens: [...exports.DSH_TOKEN_NAMES],
              mappedTokens: [...exports.MAPPED_TOKEN_NAMES],
          };
      }

    };
    __modules["./managed.js"] = function (module, exports, require) {
      "use strict";
      /**
       * Managed-mode contract for the SKILL Studio DSH theme.
       *
       * This module is pure TypeScript: no DOM, no Node built-ins, no side effects. It
       * owns the managed wire format, validation, token resolution and typography plan
       * so the browser runtime and the tests use exactly the same rules.
       *
       * ## Where managed state comes from
       *
       * The C-line VS Code integration (SKILL Studio for VS Code) serves the state from
       * the **existing local bridge** it already runs in front of the managed DSH host.
       * The DSH page is same-origin with that bridge, so this plugin fetches
       * `<adapter-prefix>/__skill-studio/theme-state` with no new port, no global
       * profile write and no companion plugin. When the route does not exist the page
       * is not managed by C and the plugin stays in standalone mode.
       *
       * ## Ownership
       *
       *  - C sends VS Code facts only (theme kind, resolved `--vscode-*` colours and
       *    the measured/configured fonts). It never sends SKILL Studio brand values or
       *    DSH token names; the rules below stay the single source.
       *  - B resolves the override layer with the verified contract rules and applies
       *    it through the official `ctx.theme.overrideTokens` API.
       *  - Typography is applied to the verified DSH body custom properties, with the
       *    previous inline value snapshotted before the first write and restored when
       *    the role is no longer managed. B never calls the durable `setFontSize` /
       *    `setFontFamily` settings writers from managed mode.
       *  - The colour-scheme preference follows VS Code through the official
       *    `ctx.theme.setTheme` entry (snapshotted and restored), never by writing
       *    presenter attributes or CSS on the DSH document element.
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.MANAGED_STATUS = exports.FONT_ROLE_SPECS = exports.MANAGED_LAYER_SOURCE = exports.MANAGED_THEME_KINDS = exports.MANAGED_ACK_PATH = exports.MANAGED_STATE_PATH = exports.MANAGED_ACK_SOURCE = exports.MANAGED_SOURCE = exports.MANAGED_PROTOCOL_VERSION = void 0;
      exports.parseManagedState = parseManagedState;
      exports.resolveManagedTokens = resolveManagedTokens;
      exports.resolvedStandaloneTokens = resolvedStandaloneTokens;
      exports.brandAccent = brandAccent;
      exports.normalizeFontFamily = normalizeFontFamily;
      exports.clampFontSize = clampFontSize;
      exports.planTypography = planTypography;
      exports.preferenceFor = preferenceFor;
      exports.buildAck = buildAck;
      const contract_js_1 = require("./contract.js");
      /** Version of the managed wire contract. */
      exports.MANAGED_PROTOCOL_VERSION = "1.0";
      /** Source marker the C-line state must carry. */
      exports.MANAGED_SOURCE = "skill-studio-vscode";
      /** Source marker this plugin echoes in an acknowledgement. */
      exports.MANAGED_ACK_SOURCE = "dsh-theme";
      /** Path (relative to the adapter prefix) that serves the managed state. */
      exports.MANAGED_STATE_PATH = "__skill-studio/theme-state";
      /** Path (relative to the adapter prefix) that receives the application ack. */
      exports.MANAGED_ACK_PATH = "__skill-studio/theme-state/ack";
      /** Theme kinds the wire contract accepts. */
      exports.MANAGED_THEME_KINDS = [
          "light",
          "dark",
          "high-contrast",
          "high-contrast-light",
      ];
      /** Exact top-level keys; an unknown key is a protocol mismatch, not data. */
      const STATE_KEYS = new Set([
          "protocolVersion",
          "source",
          "instanceId",
          "revision",
          "enabled",
          "ackToken",
          "resumeEpoch",
          "followFonts",
          "theme",
          "fonts",
      ]);
      const THEME_KEYS = new Set(["kind", "dark", "highContrast", "colors"]);
      const FONT_ROLE_KEYS = new Set(["family", "size"]);
      const FONTS_KEYS = new Set(["ui", "code", "terminal"]);
      /** A bounded, log-safe instance id. */
      const INSTANCE_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/u;
      /** A per-revision ack capability. */
      const ACK_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/u;
      /** A VS Code colour id (dotted identifier), bounded. */
      const COLOR_ID_PATTERN = /^[A-Za-z][A-Za-z0-9.]{0,80}$/u;
      /** At most this many colour probes are accepted in one revision. */
      const MAX_COLORS = 200;
      /** A font-family list is bounded; anything longer is refused, not truncated. */
      const MAX_FAMILY_LENGTH = 512;
      function isRecord(value) {
          return typeof value === "object" && value !== null && !Array.isArray(value);
      }
      function hasOnlyKeys(value, allowed) {
          for (const key of Object.keys(value)) {
              if (!allowed.has(key))
                  return false;
          }
          return true;
      }
      function isIntegerAtLeast(value, minimum) {
          return typeof value === "number" && Number.isInteger(value) && value >= minimum;
      }
      /** Whether a value contains an ASCII control character. */
      function hasControlCharacter(value) {
          for (let index = 0; index < value.length; index += 1) {
              const code = value.charCodeAt(index);
              if (code < 0x20 || code === 0x7f)
                  return true;
          }
          return false;
      }
      /** Validate one colour map: known-shape ids, safe CSS colours, bounded size. */
      function parseColors(raw) {
          if (!isRecord(raw))
              return null;
          const entries = Object.entries(raw);
          if (entries.length === 0 || entries.length > MAX_COLORS)
              return null;
          const colors = {};
          for (const [id, value] of entries) {
              if (!COLOR_ID_PATTERN.test(id))
                  return null;
              if (!(0, contract_js_1.isCssColor)(value))
                  return null;
              colors[id] = value.trim();
          }
          return colors;
      }
      /** Validate one font role. */
      function parseFontRole(raw) {
          if (!isRecord(raw) || !hasOnlyKeys(raw, FONT_ROLE_KEYS))
              return null;
          const family = raw.family;
          if (typeof family !== "string" || family.length > MAX_FAMILY_LENGTH)
              return null;
          if (hasControlCharacter(family))
              return null;
          const size = raw.size;
          if (size !== null && (typeof size !== "number" || !Number.isFinite(size)))
              return null;
          return {
              family,
              size: typeof size === "number" ? size : null,
          };
      }
      /** Validate the fonts block; `null` means "do not manage typography". */
      function parseFonts(raw) {
          if (raw === null || raw === undefined)
              return null;
          if (!isRecord(raw) || !hasOnlyKeys(raw, FONTS_KEYS))
              return undefined;
          const ui = parseFontRole(raw.ui);
          const code = parseFontRole(raw.code);
          const terminal = parseFontRole(raw.terminal);
          if (ui === null || code === null || terminal === null)
              return undefined;
          return { ui, code, terminal };
      }
      /**
       * Validate one raw managed state.
       *
       * Validation is fail-closed and ordered: envelope, identity, revision, control
       * flags, theme, fonts. A rejected revision never touches the theme.
       */
      function parseManagedState(raw) {
          if (!isRecord(raw))
              return { ok: false, reason: "not-an-object" };
          if (!hasOnlyKeys(raw, STATE_KEYS))
              return { ok: false, reason: "unknown-field" };
          if (raw.protocolVersion !== exports.MANAGED_PROTOCOL_VERSION) {
              return { ok: false, reason: "protocol-version" };
          }
          if (raw.source !== exports.MANAGED_SOURCE)
              return { ok: false, reason: "source" };
          if (typeof raw.instanceId !== "string" || !INSTANCE_ID_PATTERN.test(raw.instanceId)) {
              return { ok: false, reason: "instance-id" };
          }
          if (!isIntegerAtLeast(raw.revision, 1))
              return { ok: false, reason: "revision" };
          if (typeof raw.enabled !== "boolean")
              return { ok: false, reason: "enabled" };
          if (typeof raw.ackToken !== "string" || !ACK_TOKEN_PATTERN.test(raw.ackToken)) {
              return { ok: false, reason: "ack-token" };
          }
          if (!isIntegerAtLeast(raw.resumeEpoch, 0))
              return { ok: false, reason: "resume-epoch" };
          if (typeof raw.followFonts !== "boolean")
              return { ok: false, reason: "follow-fonts" };
          const theme = raw.theme;
          if (!isRecord(theme) || !hasOnlyKeys(theme, THEME_KEYS))
              return { ok: false, reason: "theme" };
          const kind = theme.kind;
          if (typeof kind !== "string" || !exports.MANAGED_THEME_KINDS.includes(kind)) {
              return { ok: false, reason: "theme-kind" };
          }
          if (typeof theme.dark !== "boolean" || typeof theme.highContrast !== "boolean") {
              return { ok: false, reason: "theme-scheme" };
          }
          // The flags must agree with the kind; a mismatch would fold tokens onto the
          // wrong DSH slot.
          const expectedDark = kind === "dark" || kind === "high-contrast";
          const expectedHighContrast = kind === "high-contrast" || kind === "high-contrast-light";
          if (theme.dark !== expectedDark || theme.highContrast !== expectedHighContrast) {
              return { ok: false, reason: "theme-scheme" };
          }
          let colors = parseColors(theme.colors);
          if (colors === null) {
              // A disabled state may legitimately carry no workbench colours yet; it only
              // tells B to return to standalone. An enabled state must carry a real set.
              if (!raw.enabled && isRecord(theme.colors) && Object.keys(theme.colors).length === 0) {
                  colors = {};
              }
              else {
                  return { ok: false, reason: "colors" };
              }
          }
          const fonts = parseFonts(raw.fonts);
          if (fonts === undefined)
              return { ok: false, reason: "fonts" };
          return {
              ok: true,
              state: {
                  protocolVersion: exports.MANAGED_PROTOCOL_VERSION,
                  source: exports.MANAGED_SOURCE,
                  instanceId: raw.instanceId,
                  revision: raw.revision,
                  enabled: raw.enabled,
                  ackToken: raw.ackToken,
                  resumeEpoch: raw.resumeEpoch,
                  followFonts: raw.followFonts,
                  theme: {
                      kind: kind,
                      dark: theme.dark,
                      highContrast: theme.highContrast,
                      colors,
                  },
                  fonts,
              },
          };
      }
      /**
       * Resolve the managed override layer with the verified contract.
       *
       * `resolveOverrides` is the single owner of the brand/neutral/context rules and
       * of high-contrast precedence. The resulting pairs are folded onto the scheme VS
       * Code actually renders, because DSH picks the slot for its own preference and
       * the managed frame must match VS Code even if that preference is `system`.
       */
      function resolveManagedTokens(state) {
          const resolved = (0, contract_js_1.resolveOverrides)({
              highContrast: state.theme.highContrast,
              dark: state.theme.dark,
              colors: state.theme.colors,
          });
          const scheme = state.theme.dark ? "dark" : "light";
          const tokens = {};
          const dropped = [];
          for (const [name, pair] of Object.entries(resolved.tokens)) {
              const value = pair[scheme];
              if (!(0, contract_js_1.isCssColor)(value)) {
                  dropped.push(name);
                  continue;
              }
              tokens[name] = { light: value, dark: value };
          }
          return {
              tokens,
              dropped,
              highContrast: resolved.highContrast,
          };
      }
      /** The standalone brand layer, re-exported so the runtime has one entry. */
      function resolvedStandaloneTokens() {
          return (0, contract_js_1.standaloneOverrides)();
      }
      /** Override-layer source used for both standalone and managed layers. */
      exports.MANAGED_LAYER_SOURCE = contract_js_1.THEME_LAYER_SOURCE;
      /** Fixed brand accents used only for display diagnostics, never applied alone. */
      function brandAccent(dark) {
          return dark ? contract_js_1.BRAND_PALETTE.dark.accent : contract_js_1.BRAND_PALETTE.light.accent;
      }
      /** CSS generic families that must stay unquoted. */
      const GENERIC_FAMILIES = new Set([
          "serif",
          "sans-serif",
          "monospace",
          "cursive",
          "fantasy",
          "system-ui",
          "ui-serif",
          "ui-sans-serif",
          "ui-monospace",
          "ui-rounded",
          "emoji",
          "math",
          "fangsong",
          "-apple-system",
          "blinkmacsystemfont",
      ]);
      /**
       * Normalize a font list exactly like `@deepseek-ai/dsh-client-ui-theme`.
       *
       * Quotes, backslashes, angle brackets and control characters are dropped, every
       * non-generic name is double quoted, and an empty result means "built-in stack".
       */
      function normalizeFontFamily(value) {
          return value
              .split(",")
              .map((name) => stripUnsafeFamilyCharacters(name).replace(/\s+/gu, " ").trim())
              .filter((name) => name !== "")
              .map((name) => (GENERIC_FAMILIES.has(name.toLowerCase()) ? name : `"${name}"`))
              .join(", ");
      }
      /** Drop CSS-unsafe characters from one family name (quotes, angles, controls). */
      function stripUnsafeFamilyCharacters(value) {
          let result = "";
          for (const character of value) {
              if (character === '"' ||
                  character === "'" ||
                  character === "\\" ||
                  character === "<" ||
                  character === ">") {
                  continue;
              }
              const code = character.codePointAt(0) ?? 0;
              if (code < 0x20 || code === 0x7f)
                  continue;
              result += character;
          }
          return result;
      }
      /**
       * The verified DSH 0.2.2-rc.5 typography consumer variables.
       *
       * These are the same properties DSH's own presenter writes on `<body>`; managed
       * mode writes the same names and restores the previous inline value.
       */
      exports.FONT_ROLE_SPECS = Object.freeze({
          text: {
              sizeVariable: "--dsh-content-font-size",
              familyVariable: "--dsh-font-family-text",
              min: 10,
              max: 22,
          },
          code: {
              sizeVariable: "--dsh-code-font-size",
              familyVariable: "--dsh-font-family-code",
              min: 10,
              max: 16,
          },
          terminal: {
              sizeVariable: "--dsh-terminal-font-size",
              familyVariable: "--dsh-font-family-terminal",
              min: 10,
              max: 20,
          },
      });
      /** Clamp one requested size into a role's accepted range. */
      function clampFontSize(role, size) {
          const spec = exports.FONT_ROLE_SPECS[role];
          const rounded = Math.round(size);
          const value = Math.max(spec.min, Math.min(spec.max, rounded));
          return { value, clamped: value !== rounded };
      }
      /**
       * Build the typography plan for one state.
       *
       * `followFonts: false`, a null `fonts` block or a role with neither a usable
       * size nor a usable family contributes no variable, which makes the runtime
       * restore that role to DSH's own value.
       */
      function planTypography(state) {
          const variables = new Map();
          const clamped = [];
          const roles = [];
          if (!state.enabled || !state.followFonts || state.fonts === null) {
              return { variables, clamped, roles };
          }
          const mapping = [
              { role: "text", source: state.fonts.ui },
              { role: "code", source: state.fonts.code },
              { role: "terminal", source: state.fonts.terminal },
          ];
          for (const { role, source } of mapping) {
              const spec = exports.FONT_ROLE_SPECS[role];
              let used = false;
              if (typeof source.size === "number" && Number.isFinite(source.size)) {
                  const { value, clamped: wasClamped } = clampFontSize(role, source.size);
                  variables.set(spec.sizeVariable, `${value}px`);
                  if (wasClamped) {
                      clamped.push({ role, requested: source.size, applied: value });
                  }
                  used = true;
              }
              const family = normalizeFontFamily(source.family);
              if (family !== "") {
                  variables.set(spec.familyVariable, family);
                  used = true;
              }
              if (used)
                  roles.push(role);
          }
          return { variables, clamped, roles };
      }
      /** The DSH colour-scheme preference that follows one VS Code theme kind. */
      function preferenceFor(state) {
          return state.theme.dark ? "dark" : "light";
      }
      /** Stable application status reported in the acknowledgement. */
      exports.MANAGED_STATUS = Object.freeze({
          APPLIED: "applied",
          PARTIAL: "partial",
          OVERRIDDEN: "overridden",
          FAILED: "failed",
          DISABLED: "disabled",
      });
      /** Build the ack object; callers JSON-encode it unchanged. */
      function buildAck(input) {
          return {
              protocolVersion: exports.MANAGED_PROTOCOL_VERSION,
              source: exports.MANAGED_ACK_SOURCE,
              instanceId: input.state.instanceId,
              revision: input.state.revision,
              ackToken: input.state.ackToken,
              status: input.status,
              mode: "managed",
              tokens: { applied: input.tokenCount, dropped: [...(input.dropped ?? [])] },
              typography: input.typography ?? {
                  applied: { sizes: [], families: [] },
                  restored: [],
                  clamped: [],
              },
              overridden: input.overridden ?? { preference: false, typography: false },
              errors: [...(input.errors ?? [])],
              pluginVersion: input.pluginVersion,
          };
      }

    };
    __modules["./managed-runtime.js"] = function (module, exports, require) {
      "use strict";
      /**
       * Browser-side managed runtime.
       *
       * The runtime is deliberately environment-injected: the real client plugin passes
       * the DSH theme service, `document.body.style`, `fetch` and timers, while tests
       * pass fakes. It never touches the DOM directly, so every lifecycle rule below is
       * unit-testable without a browser.
       *
       * Lifecycle rules:
       *
       *  1. **Standalone is the default.** Activation applies the brand layer before
       *     any network call. A page that is not framed by the C-line bridge never
       *     becomes managed.
       *  2. **Managed is discovered, not configured.** A 200 from the bridge state
       *     route enters managed mode; 503 means the bridge is alive but C has no
       *     captured appearance yet. A 404 is retried with a slower discovery interval
       *     instead of disabling synchronisation until reload, so a bridge restart
       *     recovers. Standalone pages (no bridge prefix) never poll.
       *  3. **One layer, replace not stack.** Every managed revision replaces B's own
       *     override layer, so repeated pushes cannot pile up partial palettes.
       *  4. **Revisions are idempotent and ordered.** A revision at or below the last
       *     applied one is ignored, except that an unacknowledged revision re-posts
       *     the exact acknowledgement that was built when it was applied.
       *  5. **Owned writes are restored.** Typography variables and the colour-scheme
       *     preference are snapshotted before the first write and restored when the
       *     role/preference is no longer managed or the plugin disposes. A property
       *     whose inline value no longer equals B's last write has been taken over by
       *     the presenter or the user; B releases it without overwriting that value.
       *  6. **Manual choices win.** A user change to the DSH preference or to DSH's
       *     durable font settings marks that aspect `overridden`; automatic following
       *     stops for it until C publishes a new `resumeEpoch`.
       *  7. **Only observed results are acknowledged.** `applied` requires the DSH
       *     preference read-back to match the requested scheme; a missing or no-op
       *     `setTheme` is reported as a partial application, never as applied.
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.ManagedRuntime = exports.MANAGED_REDISCOVERY_INTERVAL_MS = exports.MANAGED_ABSENT_THRESHOLD = exports.MANAGED_FAILURE_THRESHOLD = exports.MANAGED_ACK_TIMEOUT_MS = exports.MANAGED_REQUEST_TIMEOUT_MS = exports.MANAGED_POLL_INTERVAL_MS = void 0;
      const managed_js_1 = require("./managed.js");
      /** Default poll interval; one cheap same-origin JSON request. */
      exports.MANAGED_POLL_INTERVAL_MS = 1200;
      /** A request that takes longer than this is abandoned; the next poll retries. */
      exports.MANAGED_REQUEST_TIMEOUT_MS = 4000;
      /** An acknowledgement that takes longer than this is abandoned. */
      exports.MANAGED_ACK_TIMEOUT_MS = 3000;
      /** Consecutive failures before the runtime reports a disconnected state. */
      exports.MANAGED_FAILURE_THRESHOLD = 3;
      /** Consecutive 404s before a bridge-prefixed page falls back to standalone. */
      exports.MANAGED_ABSENT_THRESHOLD = 3;
      /** Slow re-discovery interval after the bridge route disappeared. */
      exports.MANAGED_REDISCOVERY_INTERVAL_MS = 5000;
      /** The browser-half managed controller. */
      class ManagedRuntime {
          env;
          layerDispose = null;
          owned = new Map();
          lastWritten = new Map();
          pollTimer = null;
          pollDelay = exports.MANAGED_POLL_INTERVAL_MS;
          unsubscribeTheme = null;
          stopped = false;
          managed = false;
          link = "standalone";
          enabled = true;
          revision = 0;
          instanceId = null;
          resumeEpoch = -1;
          lastStatus = null;
          lastError = null;
          transportFailures = 0;
          absentStreak = 0;
          preferenceOverridden = false;
          typographyOverridden = false;
          preferenceBaseline = null;
          preferenceBaselineCaptured = false;
          appliedPreference = null;
          fontBaseline = null;
          writingPreference = false;
          clamped = [];
          tokensApplied = 0;
          lastState = null;
          appliedEvidence = null;
          lastAckPayload = null;
          ackDelivered = false;
          inFlight = false;
          inFlightController = null;
          ackInFlight = false;
          queuedAck = null;
          ackController = null;
          constructor(environment) {
              this.env = environment;
          }
          /** Apply the standalone layer and begin managed discovery. */
          start() {
              this.applyStandaloneLayer();
              this.unsubscribeTheme = this.env.onThemeChange?.(() => this.handleThemeChange()) ?? null;
              if (this.env.stateUrl !== "") {
                  this.schedulePoll(exports.MANAGED_POLL_INTERVAL_MS);
                  void this.poll();
              }
              return () => this.dispose();
          }
          /** Stop polling, restore owned writes and remove B's layer. */
          dispose() {
              if (this.stopped)
                  return;
              this.stopped = true;
              this.stopPoll();
              try {
                  this.unsubscribeTheme?.();
              }
              catch {
                  // listener disposal is best effort
              }
              this.unsubscribeTheme = null;
              // Stop an in-flight state/ack request; the post-await `stopped` checks then
              // discard whatever it would have installed.
              try {
                  this.inFlightController?.abort();
              }
              catch {
                  // Abort is best effort.
              }
              try {
                  this.ackController?.abort();
              }
              catch {
                  // Abort is best effort.
              }
              this.inFlightController = null;
              this.ackController = null;
              this.queuedAck = null;
              this.clearManagedWrites();
              this.clearLayer();
              this.managed = false;
              this.link = "standalone";
              this.appliedEvidence = null;
              this.lastAckPayload = null;
          }
          /** Current diagnostics (no credentials, no raw colours). */
          status() {
              return {
                  mode: this.managed ? "managed" : "standalone",
                  link: this.link,
                  enabled: this.enabled,
                  revision: this.revision,
                  instanceId: this.instanceId,
                  lastStatus: this.lastStatus,
                  lastError: this.lastError,
                  transportFailures: this.transportFailures,
                  absentResponses: this.absentStreak,
                  preferenceOverridden: this.preferenceOverridden,
                  typographyOverridden: this.typographyOverridden,
                  ownedVariables: this.owned.size,
                  clamped: this.clamped,
                  tokensApplied: this.tokensApplied,
              };
          }
          // ------------------------------------------------------------------ network
          schedulePoll(delay) {
              const setIntervalFn = this.env.setInterval;
              if (setIntervalFn === undefined || this.stopped)
                  return;
              this.stopPoll();
              this.pollDelay = delay;
              this.pollTimer = setIntervalFn(() => {
                  void this.poll();
              }, delay);
          }
          stopPoll() {
              if (this.pollTimer !== null && this.env.clearInterval !== undefined) {
                  this.env.clearInterval(this.pollTimer);
              }
              this.pollTimer = null;
          }
          /** Change the discovery cadence; a no-op when the interval already matches. */
          setPollInterval(delay) {
              if (this.pollDelay === delay)
                  return;
              this.schedulePoll(delay);
          }
          /** Fetch and apply the current managed revision once. Never throws. */
          async poll() {
              if (this.stopped || this.env.stateUrl === "" || this.inFlight)
                  return;
              this.inFlight = true;
              try {
                  // The in-flight guard covers the full cycle: request, body read and apply.
                  // A new poll can therefore never overlap a slow JSON body with an apply.
                  const outcome = await this.fetchState();
                  if (this.stopped)
                      return;
                  if (outcome.kind === "failure") {
                      this.noteTransportFailure(outcome.reason);
                      return;
                  }
                  if (outcome.status === 404) {
                      this.noteAbsent();
                      return;
                  }
                  if (outcome.status === 503) {
                      // The bridge is alive but C has no captured VS Code appearance yet.
                      this.noteReachable();
                      return;
                  }
                  if (outcome.kind !== "state") {
                      this.noteTransportFailure(`http-${outcome.status}`);
                      return;
                  }
                  this.noteReachable();
                  this.lastError = null;
                  const parsed = (0, managed_js_1.parseManagedState)(outcome.payload);
                  if (!parsed.ok) {
                      // Fail closed: an invalid revision must not touch the applied theme.
                      this.lastError = `invalid-state:${parsed.reason}`;
                      this.log("managed.state.invalid", { reason: parsed.reason });
                      return;
                  }
                  this.applyState(parsed.state);
              }
              finally {
                  this.inFlight = false;
              }
          }
          /**
           * Fetch one state response, reading the JSON body inside the timeout window.
           *
           * The in-flight guard plus this timeout bound managed discovery to one request
           * at a time, so a wedged bridge cannot stack requests or leave a half-read
           * response racing the next revision.
           */
          async fetchState() {
              const timeout = this.beginTimeout(exports.MANAGED_REQUEST_TIMEOUT_MS);
              this.inFlightController = timeout.controller;
              try {
                  const response = await this.env.fetch(this.env.stateUrl, {
                      method: "GET",
                      cache: "no-store",
                      credentials: "same-origin",
                      headers: { accept: "application/json" },
                      ...(timeout.controller === null ? {} : { signal: timeout.controller.signal }),
                  });
                  if (!response.ok)
                      return { kind: "status", status: response.status };
                  const payload = await response.json();
                  return { kind: "state", status: response.status, payload };
              }
              catch (error) {
                  return {
                      kind: "failure",
                      reason: timeout.timedOut() ? "request-timeout" : errorText(error),
                  };
              }
              finally {
                  timeout.finish();
                  this.inFlightController = null;
              }
          }
          /**
           * Arm the per-request abort timer.
           *
           * A runtime without `AbortController`/timer support keeps the historical
           * unbounded request, but the in-flight guard still prevents overlap.
           */
          beginTimeout(ms) {
              const Abort = typeof globalThis.AbortController === "function" ? globalThis.AbortController : null;
              if (Abort === null || this.env.setTimeout === undefined) {
                  return { controller: null, timedOut: () => false, finish: () => { } };
              }
              const controller = new Abort();
              let timedOut = false;
              const timer = this.env.setTimeout(() => {
                  timedOut = true;
                  controller.abort();
              }, ms);
              return {
                  controller,
                  timedOut: () => timedOut,
                  finish: () => {
                      if (this.env.clearTimeout !== undefined)
                          this.env.clearTimeout(timer);
                  },
              };
          }
          noteReachable() {
              this.transportFailures = 0;
              this.absentStreak = 0;
              this.link = this.managed ? "managed" : "reconnecting";
              this.setPollInterval(exports.MANAGED_POLL_INTERVAL_MS);
          }
          noteAbsent() {
              this.absentStreak += 1;
              this.lastError = "http-404";
              if (!this.managed) {
                  // A bridge-prefixed page whose route is missing is not managed. Keep a slow
                  // discovery poll so a bridge that starts later is picked up without reload.
                  this.link = "standalone";
                  if (this.absentStreak >= exports.MANAGED_ABSENT_THRESHOLD) {
                      this.log("managed.state.absent", { managed: false, attempts: this.absentStreak });
                      // Leave managed writes once; later 404s stay in the slow discovery loop
                      // without re-creating the standalone layer on every attempt.
                      if (this.absentStreak === exports.MANAGED_ABSENT_THRESHOLD)
                          this.enterStandalone();
                      this.setPollInterval(exports.MANAGED_REDISCOVERY_INTERVAL_MS);
                  }
                  return;
              }
              this.link = this.absentStreak >= exports.MANAGED_ABSENT_THRESHOLD ? "disconnected" : "reconnecting";
              if (this.absentStreak === exports.MANAGED_ABSENT_THRESHOLD) {
                  this.log("managed.state.absent", { managed: true, attempts: this.absentStreak });
                  this.setPollInterval(exports.MANAGED_REDISCOVERY_INTERVAL_MS);
              }
          }
          noteTransportFailure(reason) {
              this.transportFailures += 1;
              this.lastError = reason;
              this.link =
                  this.transportFailures >= exports.MANAGED_FAILURE_THRESHOLD ? "disconnected" : "reconnecting";
              if (this.transportFailures === exports.MANAGED_FAILURE_THRESHOLD) {
                  this.log("managed.transport.failing", { failures: this.transportFailures, reason });
              }
          }
          /**
           * Post one acknowledgement with a timeout and a single in-flight request.
           *
           * Acks are diagnostic: a failed post must not break the Chat or block a newer
           * revision. Only the newest queued ack is sent, so retries can never reorder or
           * pile up. The full payload (token, typography, dropped tokens, errors and
           * override flags) is reused verbatim by retries.
           */
          queueAck(ack) {
              this.lastAckPayload = ack;
              this.queuedAck = ack;
              void this.flushAcks();
          }
          async flushAcks() {
              if (this.ackInFlight)
                  return;
              this.ackInFlight = true;
              try {
                  while (this.queuedAck !== null && !this.stopped) {
                      const ack = this.queuedAck;
                      this.queuedAck = null;
                      const delivered = await this.postAck(ack);
                      // Only the newest payload may mark delivery: an older in-flight ack that
                      // lands after an override was queued must not suppress the retry of the
                      // newer evidence.
                      if (delivered &&
                          !this.stopped &&
                          this.revision === ack.revision &&
                          this.lastAckPayload === ack) {
                          this.ackDelivered = true;
                      }
                  }
              }
              finally {
                  this.ackInFlight = false;
                  // The queued ack may have arrived after the loop condition was checked.
                  if (this.queuedAck !== null && !this.stopped)
                      void this.flushAcks();
              }
          }
          async postAck(ack) {
              if (this.env.ackUrl === "")
                  return false;
              const timeout = this.beginTimeout(exports.MANAGED_ACK_TIMEOUT_MS);
              this.ackController = timeout.controller;
              try {
                  const response = await this.env.fetch(this.env.ackUrl, {
                      method: "POST",
                      cache: "no-store",
                      credentials: "same-origin",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify(ack),
                      ...(timeout.controller === null ? {} : { signal: timeout.controller.signal }),
                  });
                  if (!response.ok) {
                      this.log("managed.ack.refused", { status: response.status });
                      return false;
                  }
                  return true;
              }
              catch (error) {
                  // The ack is diagnostic; a failed post must not break the Chat.
                  this.log("managed.ack.failed", {
                      error: timeout.timedOut() ? "request-timeout" : errorText(error),
                  });
                  return false;
              }
              finally {
                  timeout.finish();
                  if (this.ackController === timeout.controller)
                      this.ackController = null;
              }
          }
          // ------------------------------------------------------------------- apply
          /** Apply one validated managed revision. */
          applyState(state) {
              if (this.stopped)
                  return;
              if (state.revision < this.revision)
                  return;
              if (state.revision === this.revision) {
                  // Already applied. If the bridge never accepted the ack, re-post the exact
                  // recorded payload on this poll instead of re-applying the appearance.
                  if (!this.ackDelivered)
                      this.repostAck();
                  return;
              }
              this.managed = true;
              this.link = "managed";
              this.enabled = state.enabled;
              this.instanceId = state.instanceId;
              this.revision = state.revision;
              this.lastState = state;
              if (!state.enabled) {
                  this.clearManagedWrites();
                  this.applyStandaloneLayer();
                  // Still a managed context: C owns the channel, sync is just off. Keeping
                  // `managed` set makes the link state and later polls consistent.
                  this.managed = true;
                  this.link = "managed";
                  this.lastStatus = managed_js_1.MANAGED_STATUS.DISABLED;
                  this.ackDelivered = false;
                  const evidence = {
                      state,
                      status: managed_js_1.MANAGED_STATUS.DISABLED,
                      tokenCount: 0,
                      dropped: [],
                      typography: { applied: { sizes: [], families: [] }, restored: [], clamped: [] },
                      errors: [],
                  };
                  this.appliedEvidence = evidence;
                  this.queueAck(this.buildAckFor(evidence));
                  return;
              }
              if (state.resumeEpoch > this.resumeEpoch) {
                  this.resumeEpoch = state.resumeEpoch;
                  this.preferenceOverridden = false;
                  this.typographyOverridden = false;
                  // Force the preference back onto the VS Code choice even though the
                  // previous desired value may still be recorded.
                  this.appliedPreference = null;
                  // A resume starts a fresh baseline so only changes after it count.
                  this.fontBaseline = null;
                  this.captureFontBaseline();
              }
              else if (this.resumeEpoch < 0) {
                  this.resumeEpoch = state.resumeEpoch;
              }
              this.captureBaseline();
              const failures = [];
              const preferenceErrors = [];
              let tokensApplied = 0;
              let dropped = [];
              try {
                  const resolution = (0, managed_js_1.resolveManagedTokens)(state);
                  dropped = resolution.dropped;
                  const tokens = resolution.tokens;
                  // Build the new layer before disposing the previous one so a synchronous
                  // rejection leaves the last good appearance in place.
                  const disposeNew = this.env.theme.overrideTokens(managed_js_1.MANAGED_LAYER_SOURCE, tokens);
                  this.clearLayer();
                  this.layerDispose = disposeNew;
                  tokensApplied = Object.keys(tokens).length;
              }
              catch (error) {
                  failures.push(`tokens:${errorText(error)}`);
              }
              if (!this.preferenceOverridden) {
                  const preference = this.applyPreference(state);
                  if (!preference.ok)
                      preferenceErrors.push(`preference:${preference.reason}`);
              }
              const typography = this.applyTypography(state, failures);
              this.tokensApplied = tokensApplied;
              this.clamped = typography.clamped;
              const status = this.statusFor(state, failures, preferenceErrors, dropped, typography);
              this.lastStatus = status;
              this.ackDelivered = false;
              this.lastError = failures[0] ?? preferenceErrors[0] ?? null;
              const evidence = {
                  state,
                  status,
                  tokenCount: tokensApplied,
                  dropped,
                  typography,
                  errors: [...failures, ...preferenceErrors],
              };
              this.appliedEvidence = evidence;
              this.queueAck(this.buildAckFor(evidence));
              this.log("managed.applied", {
                  revision: state.revision,
                  status,
                  tokens: tokensApplied,
                  typography: {
                      sizes: typography.applied.sizes.length,
                      families: typography.applied.families.length,
                  },
                  preferenceErrors: preferenceErrors.length,
              });
          }
          buildAckFor(evidence) {
              return (0, managed_js_1.buildAck)({
                  state: evidence.state,
                  status: evidence.status,
                  tokenCount: evidence.tokenCount,
                  dropped: evidence.dropped,
                  typography: evidence.typography,
                  overridden: {
                      preference: this.preferenceOverridden,
                      typography: this.typographyOverridden,
                  },
                  errors: evidence.errors,
                  pluginVersion: this.env.pluginVersion,
              });
          }
          statusFor(state, failures, preferenceErrors, dropped, typography) {
              if (failures.length > 0)
                  return managed_js_1.MANAGED_STATUS.FAILED;
              if (this.preferenceOverridden || this.typographyOverridden) {
                  return managed_js_1.MANAGED_STATUS.OVERRIDDEN;
              }
              // Tokens and typography may be correct while the DSH scheme did not follow
              // (missing API, a refused theme id or a no-op implementation). That is a
              // partial result, never `applied`.
              if (preferenceErrors.length > 0)
                  return managed_js_1.MANAGED_STATUS.PARTIAL;
              if (dropped.length > 0 || typography.clamped.length > 0)
                  return managed_js_1.MANAGED_STATUS.PARTIAL;
              if (state.theme.colors["editor.background"] === undefined)
                  return managed_js_1.MANAGED_STATUS.PARTIAL;
              return managed_js_1.MANAGED_STATUS.APPLIED;
          }
          applyPreference(state) {
              const setTheme = this.env.theme.setTheme;
              if (setTheme === undefined) {
                  this.log("managed.preference.unavailable");
                  return { ok: false, reason: "unavailable" };
              }
              const desired = (0, managed_js_1.preferenceFor)(state);
              if (this.appliedPreference === desired)
                  return { ok: true };
              try {
                  this.writingPreference = true;
                  setTheme.call(this.env.theme, desired);
              }
              catch (error) {
                  this.log("managed.preference.failed", { error: errorText(error) });
                  return { ok: false, reason: errorText(error) };
              }
              finally {
                  this.writingPreference = false;
              }
              // Verify the service really switched. A missing/no-op/async implementation
              // must not be reported as applied.
              let current = null;
              try {
                  const snapshot = this.env.theme.getTheme();
                  current = typeof snapshot.preference === "string" ? snapshot.preference : null;
              }
              catch {
                  current = null;
              }
              if (current !== desired) {
                  this.log("managed.preference.not-effective", { desired, current });
                  return { ok: false, reason: "not-effective" };
              }
              this.appliedPreference = desired;
              return { ok: true };
          }
          /** Snapshot the user's preference and durable font settings before first write. */
          captureBaseline() {
              if (!this.preferenceBaselineCaptured) {
                  try {
                      const snapshot = this.env.theme.getTheme();
                      if (typeof snapshot.preference === "string" && snapshot.preference !== "") {
                          this.preferenceBaseline = snapshot.preference;
                      }
                  }
                  catch {
                      // Diagnostics only.
                  }
                  this.preferenceBaselineCaptured = true;
              }
              if (this.fontBaseline === null)
                  this.captureFontBaseline();
          }
          captureFontBaseline() {
              try {
                  const snapshot = this.env.theme.getTheme();
                  this.fontBaseline = {
                      fontSizes: snapshot.fontSizes === undefined ? null : { ...snapshot.fontSizes },
                      fontFamilies: snapshot.fontFamilies === undefined ? null : { ...snapshot.fontFamilies },
                  };
              }
              catch {
                  this.fontBaseline = null;
              }
          }
          applyTypography(state, errors) {
              const report = { sizes: [], families: [] };
              const restored = [];
              const style = this.env.bodyStyle;
              if (style === null) {
                  return { applied: report, restored, clamped: [] };
              }
              let plan = (0, managed_js_1.planTypography)(state);
              if (this.typographyOverridden) {
                  plan = { variables: new Map(), clamped: [], roles: [] };
              }
              const desired = plan.variables;
              // Restore owned properties no longer planned.
              for (const variable of [...this.owned.keys()]) {
                  if (desired.has(variable))
                      continue;
                  if (this.restoreOwned(style, variable))
                      restored.push(variable);
              }
              for (const [variable, value] of desired) {
                  try {
                      if (!this.owned.has(variable)) {
                          this.owned.set(variable, {
                              existed: style.getPropertyValue(variable) !== "",
                              value: style.getPropertyValue(variable),
                              priority: style.getPropertyPriority(variable),
                          });
                      }
                      style.setProperty(variable, value);
                      this.lastWritten.set(variable, value);
                      if (variable.includes("font-family"))
                          report.families.push(variable);
                      else
                          report.sizes.push(variable);
                  }
                  catch (error) {
                      errors.push(`typography:${errorText(error)}`);
                  }
              }
              return { applied: report, restored, clamped: plan.clamped };
          }
          /**
           * Restore one snapshot only while the inline value is still B's own write.
           *
           * If the presenter or the user changed the property after B wrote it, the
           * property has been handed over: release ownership and leave the newer value
           * untouched. This is what keeps a dispose from clobbering DSH Presenter or a
           * later user adjustment.
           */
          restoreOwned(style, variable) {
              const original = this.owned.get(variable);
              if (original === undefined)
                  return false;
              const written = this.lastWritten.get(variable);
              let current = null;
              try {
                  current = style.getPropertyValue(variable);
              }
              catch {
                  current = null;
              }
              if (written !== undefined && current !== null && current !== written) {
                  this.owned.delete(variable);
                  this.lastWritten.delete(variable);
                  this.log("managed.typography.released", { variable });
                  return false;
              }
              try {
                  if (original.existed)
                      style.setProperty(variable, original.value, original.priority);
                  else
                      style.removeProperty(variable);
              }
              catch {
                  // Restoring is best effort; the snapshot must still be released.
              }
              this.owned.delete(variable);
              this.lastWritten.delete(variable);
              return true;
          }
          // -------------------------------------------------------------- lifecycle
          clearManagedWrites() {
              const style = this.env.bodyStyle;
              if (style !== null) {
                  for (const variable of [...this.owned.keys()])
                      this.restoreOwned(style, variable);
              }
              this.restorePreference();
              this.managed = false;
          }
          restorePreference() {
              const setTheme = this.env.theme.setTheme;
              const baseline = this.preferenceBaseline;
              const applied = this.appliedPreference;
              this.preferenceBaseline = null;
              this.appliedPreference = null;
              this.preferenceBaselineCaptured = false;
              if (setTheme === undefined || baseline === null)
                  return;
              // Never overwrite a preference the user chose after B took over: a newer
              // manual choice wins over B's snapshot.
              let current = null;
              try {
                  const snapshot = this.env.theme.getTheme();
                  current = typeof snapshot.preference === "string" ? snapshot.preference : null;
              }
              catch {
                  current = null;
              }
              if (current !== null && applied !== null && current !== applied) {
                  this.log("managed.preference.user-kept", { current });
                  return;
              }
              try {
                  this.writingPreference = true;
                  setTheme.call(this.env.theme, baseline);
              }
              catch (error) {
                  this.log("managed.preference.restore-failed", { error: errorText(error) });
              }
              finally {
                  this.writingPreference = false;
              }
          }
          enterStandalone() {
              if (this.stopped)
                  return;
              this.clearManagedWrites();
              this.applyStandaloneLayer();
              this.lastStatus = null;
              this.ackDelivered = false;
              this.revision = 0;
              this.enabled = true;
              this.link = "standalone";
              this.appliedEvidence = null;
              this.lastAckPayload = null;
              this.queuedAck = null;
          }
          applyStandaloneLayer() {
              if (this.stopped)
                  return;
              try {
                  const tokens = (0, managed_js_1.resolvedStandaloneTokens)();
                  const disposeNew = this.env.theme.overrideTokens(managed_js_1.MANAGED_LAYER_SOURCE, tokens);
                  this.clearLayer();
                  this.layerDispose = disposeNew;
                  this.tokensApplied = Object.keys(tokens).length;
              }
              catch (error) {
                  this.lastError = `standalone:${errorText(error)}`;
                  this.log("managed.standalone.failed", { error: errorText(error) });
              }
          }
          clearLayer() {
              if (this.layerDispose === null)
                  return;
              try {
                  this.layerDispose();
              }
              catch {
                  // Disposal is best effort; the layer is released by the service.
              }
              this.layerDispose = null;
          }
          // ---------------------------------------------------------- manual override
          handleThemeChange() {
              if (this.stopped || !this.managed || !this.enabled || this.writingPreference)
                  return;
              let snapshot;
              try {
                  snapshot = this.env.theme.getTheme();
              }
              catch {
                  return;
              }
              // A preference change that B did not make is the user's own choice. Stop
              // forcing the scheme; it is restored only by a resume or disposal.
              if (!this.preferenceOverridden &&
                  this.appliedPreference !== null &&
                  typeof snapshot.preference === "string" &&
                  snapshot.preference !== this.appliedPreference) {
                  this.preferenceOverridden = true;
                  this.lastStatus = managed_js_1.MANAGED_STATUS.OVERRIDDEN;
                  this.log("managed.override.preference");
                  this.ackCurrent();
              }
              // DSH's durable font settings change only when the user edits Appearance.
              // Managed typography lives on inline body variables, so a settings change is
              // an unambiguous manual override of that role set.
              if (!this.typographyOverridden && this.fontBaseline !== null) {
                  const sizesChanged = this.fontBaseline.fontSizes !== null &&
                      snapshot.fontSizes !== undefined &&
                      !sameNumberRecord(this.fontBaseline.fontSizes, snapshot.fontSizes);
                  const familiesChanged = this.fontBaseline.fontFamilies !== null &&
                      snapshot.fontFamilies !== undefined &&
                      !sameStringRecord(this.fontBaseline.fontFamilies, snapshot.fontFamilies);
                  if (sizesChanged || familiesChanged) {
                      this.typographyOverridden = true;
                      this.lastStatus = managed_js_1.MANAGED_STATUS.OVERRIDDEN;
                      const style = this.env.bodyStyle;
                      if (style !== null) {
                          for (const variable of [...this.owned.keys()])
                              this.restoreOwned(style, variable);
                      }
                      this.log("managed.override.typography");
                      this.ackCurrent();
                  }
              }
          }
          /** Re-send the ack for the current revision (override/status change). */
          ackCurrent() {
              if (this.appliedEvidence === null || this.stopped)
                  return;
              this.ackDelivered = false;
              const evidence = {
                  ...this.appliedEvidence,
                  status: this.lastStatus ?? this.appliedEvidence.status,
              };
              this.queueAck(this.buildAckFor(evidence));
          }
          /** Re-post the recorded ack byte-for-byte for a retry of the same revision. */
          repostAck() {
              if (this.lastAckPayload === null) {
                  this.ackCurrent();
                  return;
              }
              this.queueAck(this.lastAckPayload);
          }
          log(event, data) {
              this.env.log?.(event, data);
          }
      }
      exports.ManagedRuntime = ManagedRuntime;
      /** Human-readable error text with a stable fallback. */
      function errorText(value) {
          if (value instanceof Error && value.message !== "")
              return value.message;
          if (typeof value === "string" && value !== "")
              return value;
          return "unknown";
      }
      function sameNumberRecord(left, right) {
          const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
          for (const key of keys) {
              if (left[key] !== right[key])
                  return false;
          }
          return true;
      }
      function sameStringRecord(left, right) {
          const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
          for (const key of keys) {
              if (left[key] !== right[key])
                  return false;
          }
          return true;
      }

    };
    __modules["./client.js"] = function (module, exports, require) {
      "use strict";
      /**
       * Browser half of the SKILL Studio DSH theme.
       *
       * This is a real DSH client plugin: DSH's client-module loader materializes the
       * bundle produced from this file (`lib/client.js`, generated by
       * `scripts/theme-plugin/build-theme-plugin.mjs`).
       *
       * ## Two modes, one plugin
       *
       *  - **Standalone** (plain DSH, or a DSH not served through the C-line local
       *    bridge): apply the verified brand + brand-neutral layer through the official
       *    `ctx.theme.overrideTokens` API. Nothing else is touched.
       *  - **Managed** (the page is served through the C-line bridge that fronts a
       *    controlled DSH instance): poll the same-origin bridge state route, validate
       *    one revision, resolve the full context layer with the verified contract, and
       *    apply it. Typography follows the verified DSH body variables with an
       *    ownership snapshot, and the colour scheme follows through `setTheme`.
       *
       * The bridge discovery is deliberately data-driven: a 404 means "not managed"
       * and the plugin stays standalone; a 200 enters managed mode. There is no URL
       * parameter, profile key or global that could silently change a plain DSH.
       *
       * Why `inject: ["theme"]`: DSH's `ctx.theme` is provided by the shipped
       * `@deepseek-ai/dsh-client-ui-theme` plugin. Declaring the service dependency
       * holds activation until the service exists instead of throwing on a composition
       * that has no theme plugin.
       */
      Object.defineProperty(exports, "__esModule", { value: true });
      exports.THEME_LAYER_SOURCE = exports.MANAGED_PROTOCOL_VERSION = exports.CLIENT_PLUGIN_VERSION = void 0;
      exports.bridgeUrls = bridgeUrls;
      const contract_js_1 = require("./contract.js");
      Object.defineProperty(exports, "THEME_LAYER_SOURCE", { enumerable: true, get: function () { return contract_js_1.THEME_LAYER_SOURCE; } });
      const managed_js_1 = require("./managed.js");
      Object.defineProperty(exports, "MANAGED_PROTOCOL_VERSION", { enumerable: true, get: function () { return managed_js_1.MANAGED_PROTOCOL_VERSION; } });
      const managed_runtime_js_1 = require("./managed-runtime.js");
      /** Read the browser globals without requiring the DOM type library. */
      function browserGlobals() {
          const scope = globalThis;
          return {
              window: scope.window ?? null,
              document: scope.document ?? null,
          };
      }
      /**
       * Opt-in startup timeline probe (P06–P10).
       *
       * Activated only when the extension appends `ssnStartupProbe=1` to the adapter
       * frame URL (its startup probe is enabled). Without the marker no timer or
       * observer exists. Posts plain data to the embedding Webview shell, which
       * already source- and origin-checks the frame before forwarding to the host.
       */
      function installStartupProbe(page, documentRef) {
          const doc = documentRef;
          const scope = globalThis;
          const parent = page.parent;
          if (typeof parent?.postMessage !== "function")
              return () => { };
          const hostParent = parent;
          const posted = new Set();
          const post = (point, detail) => {
              if (posted.has(point))
                  return;
              posted.add(point);
              try {
                  hostParent.postMessage({ type: "startup/mark", point, at: Date.now(), detail: detail ?? null }, "*");
              }
              catch {
                  // The probe is best effort and must never disturb the theme plugin.
              }
          };
          post("P06", {
              readyState: doc.readyState ?? null,
              timeOrigin: typeof performance === "undefined" ? null : performance.timeOrigin,
          });
          let stopped = false;
          let timer;
          let timeout;
          const stop = () => {
              if (stopped)
                  return;
              stopped = true;
              if (timer !== undefined)
                  scope.clearInterval?.(timer);
              if (timeout !== undefined)
                  scope.clearTimeout?.(timeout);
          };
          timer = scope.setInterval?.(() => {
              if (stopped)
                  return;
              const root = doc.querySelector("#root");
              if (!posted.has("P07") && root !== null && (root.childElementCount ?? 0) > 0) {
                  post("P07", { childCount: root.childElementCount ?? 0 });
              }
              const composer = doc.querySelector('[data-composer-input][contenteditable="true"]');
              if (composer !== null) {
                  const rect = composer.getBoundingClientRect();
                  const style = scope.getComputedStyle?.(composer);
                  const visible = rect.width > 0 &&
                      rect.height > 0 &&
                      style?.display !== "none" &&
                      style?.visibility !== "hidden";
                  if (visible) {
                      post("P08", { width: Math.round(rect.width), height: Math.round(rect.height) });
                      const editable = composer.isContentEditable === true &&
                          composer.getAttribute("aria-disabled") !== "true" &&
                          composer.getAttribute("disabled") === null;
                      if (editable)
                          post("P09", {});
                  }
              }
              if (!posted.has("P10")) {
                  const sessionEl = doc.querySelector("[data-conversation-session]");
                  const sessionId = sessionEl?.getAttribute("data-conversation-session") ?? "";
                  let selected = null;
                  try {
                      selected = scope.localStorage?.getItem("dsh.sessions.current") ?? null;
                  }
                  catch {
                      selected = null;
                  }
                  if (sessionId !== "" && selected !== null)
                      post("P10", { sessionId });
              }
              if (posted.has("P07") && posted.has("P08") && posted.has("P09") && posted.has("P10"))
                  stop();
          }, 50);
          timeout = scope.setTimeout?.(stop, 60_000);
          return stop;
      }
      const plugin = {
          name: "skill-studio-theme",
          inject: ["theme"],
          apply(ctx) {
              const globals = browserGlobals();
              const page = globals.window;
              const documentRef = globals.document;
              const pathname = page?.location.pathname ?? "";
              const windowName = globalThis.name ?? "";
              const bridge = bridgeUrls(pathname);
              const theme = ctx.theme;
              // `theme/change` is DSH's only continuous-sync entry. A context without `on`
              // (a minimal test context) simply has no manual-override detection.
              const onThemeChange = typeof ctx.on === "function"
                  ? (listener) => {
                      const disposer = ctx.on?.("theme/change", listener);
                      return typeof disposer === "function" ? disposer : undefined;
                  }
                  : undefined;
              if (page !== null && documentRef !== null && windowName === "ssn-startup-probe") {
                  ctx.effect(() => installStartupProbe(page, documentRef), "skill-studio-theme: startup probe");
              }
              ctx.effect(() => {
                  const runtime = new managed_runtime_js_1.ManagedRuntime({
                      theme,
                      bodyStyle: bodyStyleOf(documentRef),
                      stateUrl: bridge.stateUrl,
                      ackUrl: bridge.ackUrl,
                      fetch: (url, init) => page === null ? Promise.reject(new Error("no browser fetch")) : page.fetch(url, init),
                      now: () => Date.now(),
                      setInterval: (callback, ms) => setInterval(callback, ms),
                      clearInterval: (handle) => clearInterval(handle),
                      setTimeout: (callback, ms) => setTimeout(callback, ms),
                      clearTimeout: (handle) => clearTimeout(handle),
                      log: (event, data) => {
                          // DSH has no client log channel available to plugins; diagnostics are
                          // deliberately silent in production and observable through the ack.
                          void event;
                          void data;
                      },
                      pluginVersion: exports.CLIENT_PLUGIN_VERSION,
                      onThemeChange,
                  });
                  const disposeRuntime = runtime.start();
                  // Best-effort restore when the Chat Webview is torn down: pagehide still
                  // lets the runtime remove B's inline typography and ask DSH to restore the
                  // snapshotted preference. The `dsh-theme` effect cleanup does the same on
                  // a normal plugin disposal.
                  const onPageHide = () => {
                      runtime.dispose();
                  };
                  page?.addEventListener?.("pagehide", onPageHide);
                  return () => {
                      page?.removeEventListener?.("pagehide", onPageHide);
                      disposeRuntime();
                  };
              }, "skill-studio-theme: override layer");
          },
      };
      /** Version reported in the acknowledgement; the build script does not inject it. */
      exports.CLIENT_PLUGIN_VERSION = "0.2.0";
      /** Resolve the same-origin bridge endpoints from the page path. */
      function bridgeUrls(pathname) {
          const match = /^\/(dsh-[A-Za-z0-9-]{8,64})(?:\/|$)/u.exec(pathname);
          if (match === null)
              return { stateUrl: "", ackUrl: "" };
          const prefix = `/${match[1]}/`;
          return {
              stateUrl: `${prefix}${managed_js_1.MANAGED_STATE_PATH}`,
              ackUrl: `${prefix}${managed_js_1.MANAGED_ACK_PATH}`,
          };
      }
      /** Narrow `document.body.style` to the injected interface. */
      function bodyStyleOf(documentRef) {
          if (documentRef === null)
              return null;
          const style = documentRef.body?.style;
          if (style === undefined)
              return null;
          return {
              getPropertyValue: (name) => style.getPropertyValue(name),
              getPropertyPriority: (name) => style.getPropertyPriority(name),
              setProperty: (name, value, priority) => style.setProperty(name, value, priority),
              removeProperty: (name) => {
                  style.removeProperty(name);
              },
          };
      }
      exports.default = plugin;

    };
    function __require(id) {
      var cached = __cache[id];
      if (cached !== undefined) return cached.exports;
      var module = { exports: {} };
      __cache[id] = module;
      __modules[id](module, module.exports, __require);
      return module.exports;
    }
    var entry = __require("./client.js");
    return entry.default !== undefined ? entry.default : entry;
  },
});

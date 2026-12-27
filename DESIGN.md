# Knotplane site design contract

The public site is a calm, dark reference for installing and operating a
self-hosted control plane. It prioritizes instructions, commands, and
operational limits over decoration.

## Theme and tokens

Only the dark theme is currently supported. Its palette and semantic roles are
defined once in `src/styles/global.css`.

- Use `--kp-page-surface` with `--kp-page-text` for the page canvas.
- Use `--kp-card-surface` with `--kp-surface-text` for cards, code groups, and
  documentation surfaces.
- Use `--kp-secondary-text` for explanatory copy and `--kp-muted-text` for
  supporting metadata.
- Use `--kp-border` for a normal boundary and `--kp-border-hover` for an
  interactive boundary.
- Use `--kp-focus` for every keyboard focus indicator and link emphasis.
- Use `--kp-action-primary-surface` with `--kp-action-primary-text` for a
  primary action. Its hover state is `--kp-action-primary-hover-surface`.
- Use `--kp-good`, `--kp-warning`, and `--kp-bad` only for status or feedback.

Palette values and illustration-only values stay in `global.css`. A component
stylesheet must consume a role rather than add a colour literal. The
`--kp-figure-*` roles are reserved for the landing-page system diagram.

## Scales

Use `--kp-space-1` through `--kp-space-6` for new shared spacing. Controls use
`--kp-radius-control`, and cards or sections use `--kp-radius-surface`. Existing
layout-specific `clamp()` values remain valid for responsive page composition.

## Shared patterns

### Links and buttons

Links and controls always show the shared 2px `--kp-focus` outline with a 3px
offset. Primary actions use the action pair above. Copy controls report success
or failure through their adjacent `role="status"` live region.

### Surfaces and code

Use a page or card pair explicitly. Code blocks use the card surface and
`--kp-code-text`, remain horizontally scrollable, and must not clip a command.

### Documentation

Documentation uses `docs.css` for the shared navigation, command card,
callout, and responsive table patterns. Landing-page installation commands use
the same action and code roles in `home.css`.

## Verification

For UI changes, run `KNOTPLANE_E2E_HELPER_DIR=/absolute/playwright-helper npm
run test:ui`. The helper lives outside this repository and contains the
`playwright` package. The test builds the actual Astro routes and checks `/`
and `/docs/` at 320px and 1440px, installation mode selection, clipboard
success and failure feedback, keyboard focus visibility, horizontal overflow,
and text contrast on its computed visible surface. Also run `npm run check`,
`npm run test:home`, and `npm run test:docs-usage`.

Before adding a light theme, define the same semantic roles under a theme
selector and extend `test/ui.mjs` to exercise it. Do not create a separate
token naming scheme.

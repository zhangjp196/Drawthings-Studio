# Vue Flow browser distribution

The three distribution files in this directory originate from
`@vue-flow/core` 1.48.2 (`dist/vue-flow-core.iife.js`, `dist/style.css`, and
`dist/theme-default.css`). The IIFE exports `VueFlowCore` and expects the existing
Vue 3 browser global; it must load after `vue.global.prod.js`. The IIFE has one local
compatibility fix: `isDev()` uses the literal `"production"` instead of the undefined
`production` identifier emitted by the upstream build, avoiding a runtime error when
mounting a canvas; trailing spaces in a few error messages were also removed. The package declares
Vue `^3.3.0` as a peer dependency. This application ships Vue 3.5.13.

Source: https://www.npmjs.com/package/@vue-flow/core/v/1.48.2

The upstream browser bundle contains dependencies. Their license texts and the Vue
Flow license are retained in `licenses/`; versions correspond to the dependencies
resolved for the upstream package distribution: Vue Flow 1.48.2, VueUse 10.11.1,
vue-demi 0.14.10, d3-drag 3.0.1, d3-dispatch 3.0.2, d3-selection 3.0.1,
d3-interpolate 3.0.2, d3-color 3.1.1, d3-zoom 3.0.1, d3-transition 3.0.2,
d3-ease 3.0.2 and d3-timer 3.0.2. Vue Flow and VueUse are MIT licensed; d3
dependencies are ISC except d3-ease, which is BSD-3-Clause. The included license
files record the versions resolved when this distribution was acquired; upstream's
prebuilt bundle does not publish its exact dependency lockfile in the npm package.

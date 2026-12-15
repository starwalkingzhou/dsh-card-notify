/**
 * dsh-card-notify - stable loader entry.
 *
 * The DSH loader caches an imported plugin module by package name and never
 * re-imports it, so an upgraded package would otherwise keep running the code
 * loaded by the previous version until the host restarts. This entry re-imports
 * the real implementation with a cache-busting query, so installing an update
 * (or toggling the row) picks up new code.
 *
 * @module dsh-card-notify
 */

const impl = await import(new URL(`./impl.js?v=${Date.now()}`, import.meta.url))

/** Plugin name shown by the loader. */
export const name = 'dsh-card-notify'

/** Host body. */
export const apply = impl.apply

/** Settings document served for this row; undefined when schemastery is absent. */
export const Config = impl.Config

/** Manual self-test: draw one card without waiting for a real event. */
export const notifyTest = impl.notifyTest

/**
 * Feature flags, read from the environment so a feature can go live with a config change
 * (`fly secrets set` / fly.toml `[env]`) and no code change. Unset means off.
 */

/**
 * Outlays (utlägg) are still being built. While this is off, only admins and treasurers see the
 * real outlays pages; everyone else sees a "work in progress" notice. Set `OUTLAYS_OPEN=true`
 * to open the feature to every member.
 */
export function outlaysOpenToAll(): boolean {
  return process.env.OUTLAYS_OPEN === 'true';
}

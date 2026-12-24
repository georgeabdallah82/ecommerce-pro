// Which commit the live Worker is running: the deploy (.github/workflows/ci.yml) uploads BUILD_COMMIT with the
// version, and its last step waits until this answers with the commit it just shipped, so a deploy that did not
// really go live fails the run and the owner is alerted (check-alerts.yml). No database: safe to call often.
export function GET() {
  const commit = (process.env.BUILD_COMMIT || '').trim()
  return Response.json(
    { commit: /^[0-9a-f]{7,40}$/.test(commit) ? commit : null },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } },
  )
}

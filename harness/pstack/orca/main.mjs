import { install, refreshInstalled, status, summarize, uninstall } from './installer.mjs'

const actions = { install, status, uninstall }

export default async function activate(orca) {
  async function showVersion() {
    try {
      const installed = status().version?.split('\n')[0]
      await orca.host.call('statusBar.update', {
        id: 'pstack-harness-version',
        text: installed ?? 'pstack Harness',
        tooltip: installed ?? 'pstack Harness: run Install or update to install skills',
      })
    } catch (error) {
      orca.log(String(error))
    }
  }

  for (const [name, run] of Object.entries(actions)) {
    const handler = async (input) => {
      const result = run({ dryRun: input?.dryRun === true })
      await showVersion()
      return summarize(result)
    }
    orca.commands.register(`pstack-harness.${name}`, handler)
    orca.panels.handle(name, handler)
  }

  try {
    const result = refreshInstalled()
    if (result) orca.log(summarize(result))
  } catch (error) {
    orca.log(`pstack harness update failed: ${error.message}`)
  }
  await showVersion()
}

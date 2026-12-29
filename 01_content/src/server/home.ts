import { homedir } from 'node:os'
import { resolve } from 'node:path'

/** Same rule as the official @deepseek-ai/dsh-home-paths: DSH_HOME when it is not blank, else ~/.dsh. */
export function dshHome(env: NodeJS.ProcessEnv = process.env): string {
  const value = env.DSH_HOME !== undefined && env.DSH_HOME.trim() ? env.DSH_HOME : resolve(homedir(), '.dsh')
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return resolve(homedir(), value.slice(2))
  return resolve(value)
}

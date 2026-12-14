import { appContext } from 'rapp'
import { MusicControllerScene } from './MusicControllerScene'

export async function main(): Promise<void> {
  await appContext.runScene(MusicControllerScene, { on: 'glasses' })
}

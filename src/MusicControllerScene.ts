import {
  Button,
  Column,
  Row,
  Space,
  Text,
  UIScene,
  audioPlayback,
  state,
  type PlaybackTarget,
  type UI,
} from 'rapp'
import { playlist } from './playlist'

const colors = {
  background: 0x080d18,
  surface: 0x111c2c,
  text: 0xf3f6fc,
  muted: 0x9ba9bd,
  accent: 0x87f0c2,
}

export class MusicControllerScene extends UIScene {
  private readonly trackTitle = state(playlist[0]?.title ?? 'No tracks added')
  private readonly artist = state(playlist[0]?.artist ?? 'Add audio files to res/music')
  private readonly status = state(
    playlist.length > 0
      ? 'Ready to play'
      : 'Add tracks in src/playlist.ts to get started',
  )
  private readonly playLabel = state('Play')
  private readonly outputLabel = state('Output: Phone')
  private readonly busy = state(false)
  private readonly hasTracks = state(playlist.length > 0)

  private selectedIndex = 0
  private target: PlaybackTarget = 'phone'
  private requestId: string | undefined

  protected override buildContent(): UI {
    this.setFocusWrapEnabled(true)
    return Column({ align: 'center', justify: 'center' }, [
      Text({ gravity: 'center', str: 'MUSIC CONTROLLER' }).style({
        width: 440,
        height: 28,
        fontSize: 16,
        textColor: colors.accent,
      }),
      Space(18),
      Column({ align: 'center', justify: 'center' }, [
        Text({ gravity: 'center', str: this.trackTitle, maxLines: 2 }).style({
          width: 380,
          height: 60,
          fontSize: 28,
          textColor: colors.text,
        }),
        Space(8),
        Text({ gravity: 'center', str: this.artist, maxLines: 1 }).style({
          width: 380,
          height: 26,
          fontSize: 16,
          textColor: colors.muted,
        }),
      ]).style({
        width: 440,
        height: 132,
        padding: 18,
        background: colors.surface,
        borderRadius: 20,
      }),
      Space(18),
      Row({ align: 'center', justify: 'center' }, [
        Button({ label: 'Previous', disabled: this.busy || !this.hasTracks }).design({ kind: 'secondary' })
          .style({ width: 112, height: 48, borderRadius: 14 })
          .onClick(() => this.runAction(() => this.changeTrack(-1))),
        Space(12),
        Button({
          label: this.playLabel,
          disabled: this.busy || !this.hasTracks,
        }).design({ kind: 'primary' })
          .style({ width: 128, height: 48, borderRadius: 14 })
          .onClick(() => this.runAction(() => this.togglePlayback())),
        Space(12),
        Button({ label: 'Next', disabled: this.busy || !this.hasTracks }).design({ kind: 'secondary' })
          .style({ width: 112, height: 48, borderRadius: 14 })
          .onClick(() => this.runAction(() => this.changeTrack(1))),
      ]),
      Space(12),
      Button({ label: this.outputLabel, disabled: this.busy })
        .design({ kind: 'quiet' })
        .style({ width: 220, height: 40, borderRadius: 12 })
        .onClick(() => this.toggleTarget()),
      Space(12),
      Text({ gravity: 'center', str: this.status, maxLines: 2 }).style({
        width: 440,
        height: 44,
        fontSize: 13,
        textColor: colors.muted,
      }),
    ]).style({
      width: 500,
      height: 340,
      padding: 20,
      background: colors.background,
      borderRadius: 24,
    })
  }

  private async runAction(action: () => Promise<void>): Promise<void> {
    if (this.busy.get()) return
    this.busy.set(true)
    try {
      await action()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error('Music playback failed:', error)
      this.status.set(`Playback failed: ${message}`)
    } finally {
      this.busy.set(false)
    }
  }

  private async togglePlayback(): Promise<void> {
    const requestId = this.requestId
    if (!requestId) {
      await this.startCurrentTrack()
      return
    }

    const request = await audioPlayback.status(requestId)
    if (request.state === 'playing') {
      await audioPlayback.pause(requestId)
      this.playLabel.set('Play')
      this.status.set('Paused')
      return
    }

    if (request.state === 'paused') {
      await audioPlayback.resume(requestId)
      this.playLabel.set('Pause')
      this.status.set('Playing')
      return
    }

    if (request.state === 'queued') {
      await audioPlayback.stop(requestId)
      this.requestId = undefined
      this.playLabel.set('Play')
      this.status.set('Playback stopped')
      return
    }

    this.requestId = undefined
    await this.startCurrentTrack()
  }

  private async changeTrack(offset: number): Promise<void> {
    if (playlist.length === 0) return
    if (this.requestId) {
      await audioPlayback.stop(this.requestId)
      this.requestId = undefined
    }
    this.selectedIndex = (this.selectedIndex + offset + playlist.length) % playlist.length
    this.updateTrack()
    await this.startCurrentTrack()
  }

  private async startCurrentTrack(): Promise<void> {
    const track = playlist[this.selectedIndex]
    if (!track) {
      this.status.set('Add tracks in src/playlist.ts to get started')
      return
    }

    const capabilities = await audioPlayback.capabilities()
    const target = capabilities.targets.find(item => item.target === this.target)
    if (!target?.available) {
      this.playLabel.set('Play')
      this.status.set(`${this.target === 'phone' ? 'Phone' : 'Glasses'} audio is unavailable`)
      return
    }

    const request = await audioPlayback.playResource({
      resId: track.resource,
      targets: [this.target],
      conflict: 'interrupt',
      onTargetLoss: 'stopAll',
    })
    this.requestId = request.requestId
    if (request.state === 'playing') {
      this.playLabel.set('Pause')
      this.status.set('Playing')
    } else if (request.state === 'queued') {
      this.playLabel.set('Stop')
      this.status.set('Playback queued')
    } else {
      this.requestId = undefined
      this.playLabel.set('Play')
      this.status.set(request.state === 'completed' ? 'Track finished' : `Playback ${request.state}`)
    }
  }

  private toggleTarget(): void {
    this.target = this.target === 'phone' ? 'glasses' : 'phone'
    this.outputLabel.set(`Output: ${this.target === 'phone' ? 'Phone' : 'Glasses'}`)
    this.status.set(`Output for next playback: ${this.target === 'phone' ? 'phone' : 'glasses'}`)
  }

  private updateTrack(): void {
    const track = playlist[this.selectedIndex]
    if (!track) return
    this.trackTitle.set(track.title)
    this.artist.set(track.artist)
  }
}

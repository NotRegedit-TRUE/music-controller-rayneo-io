import {
  Button,
  Column,
  Row,
  Space,
  Text,
  TextField,
  TcpSocket,
  UIScene,
  state,
  type UI,
} from 'rapp'

interface BridgeMessage {
  type?: string
  ok?: boolean
  title?: string
  artist?: string
  app?: string
  playing?: boolean
  error?: string
}

const colors = {
  background: 0x080d18,
  surface: 0x111c2c,
  text: 0xf3f6fc,
  muted: 0x9ba9bd,
  accent: 0x87f0c2,
}

const bridgeHost = '127.0.0.1'
const bridgePort = 38241

export class MusicControllerScene extends UIScene {
  private readonly pairingPin = state('')
  private readonly trackTitle = state('Connect to Android companion')
  private readonly artist = state('Enable Notification Access in the phone app')
  private readonly appName = state('')
  private readonly status = state('Open the companion app on your Android phone')
  private readonly playLabel = state('Play')
  private readonly connected = state(false)
  private readonly busy = state(false)

  private socket: TcpSocket | undefined
  private readonly unsubscribers: Array<() => void> = []
  private pollTimer: ReturnType<typeof setInterval> | undefined
  private decoder = new TextDecoder()
  private incoming = ''

  protected override onCreate(): void {
    this.container.registerSceneCleanup(() => this.disconnect())
  }

  protected override buildContent(): UI {
    this.setFocusWrapEnabled(true)
    return Column({ align: 'center', justify: 'center' }, [
      Text({ gravity: 'center', str: 'MUSIC CONTROLLER' }).style({
        width: 440,
        height: 28,
        fontSize: 16,
        textColor: colors.accent,
      }),
      Space(12),
      Column({ align: 'center', justify: 'center' }, [
        Text({ gravity: 'center', str: this.trackTitle, maxLines: 2 }).style({
          width: 380,
          height: 54,
          fontSize: 26,
          textColor: colors.text,
        }),
        Space(5),
        Text({ gravity: 'center', str: this.artist, maxLines: 1 }).style({
          width: 380,
          height: 22,
          fontSize: 15,
          textColor: colors.muted,
        }),
        Text({ gravity: 'center', str: this.appName, maxLines: 1 }).style({
          width: 380,
          height: 18,
          fontSize: 12,
          textColor: colors.accent,
        }),
      ]).style({
        width: 440,
        height: 116,
        padding: 14,
        background: colors.surface,
        borderRadius: 20,
      }),
      Space(10),
      Row({ align: 'center', justify: 'center' }, [
        Button({ label: 'Previous', disabled: !this.connected || this.busy })
          .design({ kind: 'secondary' })
          .style({ width: 112, height: 42, borderRadius: 14 })
          .onClick(() => this.runAction(() => this.sendCommand('previous'))),
        Space(12),
        Button({
          label: this.playLabel,
          disabled: !this.connected || this.busy,
        }).design({ kind: 'primary' })
          .style({ width: 112, height: 42, borderRadius: 14 })
          .onClick(() => this.runAction(() => this.sendCommand('toggle'))),
        Space(12),
        Button({ label: 'Next', disabled: !this.connected || this.busy })
          .design({ kind: 'secondary' })
          .style({ width: 112, height: 42, borderRadius: 14 })
          .onClick(() => this.runAction(() => this.sendCommand('next'))),
      ]),
      Space(7),
      Row({ align: 'center', justify: 'center' }, [
        Button({ label: 'Volume -', disabled: !this.connected || this.busy })
          .design({ kind: 'quiet' })
          .style({ width: 132, height: 36, borderRadius: 12 })
          .onClick(() => this.runAction(() => this.sendCommand('volumeDown'))),
        Space(12),
        Button({ label: 'Volume +', disabled: !this.connected || this.busy })
          .design({ kind: 'quiet' })
          .style({ width: 132, height: 36, borderRadius: 12 })
          .onClick(() => this.runAction(() => this.sendCommand('volumeUp'))),
      ]),
      Space(7),
      Row({ align: 'center', justify: 'center' }, [
        TextField({
          bind: this.pairingPin,
          placeholder: '6-digit phone code',
          maxLength: 6,
          keyboardType: 'number',
        }).style({ width: 200, height: 38 }),
        Space(10),
        Button({ label: 'Connect', disabled: this.busy })
          .design({ kind: 'secondary' })
          .style({ width: 112, height: 38, borderRadius: 12 })
          .onClick(() => this.runAction(() => this.connectToCompanion())),
      ]),
      Space(6),
      Text({ gravity: 'center', str: this.status, maxLines: 2 }).style({
        width: 440,
        height: 34,
        fontSize: 12,
        textColor: colors.muted,
      }),
    ]).style({
      width: 500,
      height: 370,
      padding: 14,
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
      if (!this.connected.get()) this.disconnect()
      this.showFailure(error)
    } finally {
      this.busy.set(false)
    }
  }

  private async connectToCompanion(): Promise<void> {
    const pin = this.pairingPin.get().trim()
    if (!/^\d{6}$/.test(pin)) {
      throw new Error('Enter the six-digit code shown in the Android companion app')
    }

    this.disconnect()
    this.status.set('Connecting to the Android companion...')
    const socket = new TcpSocket()
    this.socket = socket
    this.decoder = new TextDecoder()
    this.incoming = ''
    this.unsubscribers.push(
      socket.onData(data => this.receive(data)),
      socket.onError(error => this.showFailure(error)),
      socket.onClose(() => {
        const wasConnected = this.connected.get()
        this.connected.set(false)
        this.stopPolling()
        if (wasConnected) this.status.set('Companion connection closed')
      }),
    )
    await socket.connect({
      host: bridgeHost,
      port: bridgePort,
      connectTimeoutMs: 5000,
    })
    await this.sendLine({ type: 'auth', pin })
    this.status.set('Checking pairing code...')
  }

  private async sendCommand(action: string): Promise<void> {
    if (!this.socket || !this.connected.get()) {
      throw new Error('Connect to the Android companion first')
    }
    await this.sendLine({ type: 'command', action })
  }

  private async requestState(): Promise<void> {
    if (!this.socket || !this.connected.get()) return
    await this.sendLine({ type: 'state' })
  }

  private async sendLine(message: Record<string, string>): Promise<void> {
    const socket = this.socket
    if (!socket) throw new Error('No companion connection')
    await socket.send(new TextEncoder().encode(`${JSON.stringify(message)}\n`))
  }

  private receive(data: Uint8Array): void {
    this.incoming += this.decoder.decode(data, { stream: true })
    let newline = this.incoming.indexOf('\n')
    while (newline >= 0) {
      const line = this.incoming.slice(0, newline).trim()
      this.incoming = this.incoming.slice(newline + 1)
      if (line) this.handleMessage(line)
      newline = this.incoming.indexOf('\n')
    }
    if (this.incoming.length > 4096) {
      this.showFailure(new Error('Companion sent an oversized message'))
      this.disconnect()
    }
  }

  private handleMessage(line: string): void {
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch (error) {
      this.showFailure(new Error(`Invalid companion response: ${String(error)}`))
      return
    }
    if (typeof value !== 'object' || value === null) {
      this.showFailure(new Error('Invalid companion response'))
      return
    }
    const message = value as BridgeMessage

    if (message.type === 'auth') {
      if (!message.ok) {
        this.connected.set(false)
        this.status.set(message.error ?? 'Pairing code rejected')
        return
      }
      this.connected.set(true)
      this.status.set('Connected to Android media controls')
      this.startPolling()
      void this.requestState().catch(error => this.showFailure(error))
      return
    }

    if (message.type === 'error') {
      this.status.set(message.error ?? 'Companion request failed')
      return
    }

    if (message.type === 'state') {
      if (!message.ok) {
        this.trackTitle.set('No active music session')
        this.artist.set('')
        this.appName.set('')
        this.playLabel.set('Play')
        this.status.set(message.error ?? 'Start playback in a music app')
        return
      }
      this.trackTitle.set(message.title || 'Unknown track')
      this.artist.set(message.artist || 'Unknown artist')
      this.appName.set(message.app || '')
      this.playLabel.set(message.playing ? 'Pause' : 'Play')
      this.status.set('Connected')
    }
  }

  private startPolling(): void {
    this.stopPolling()
    this.pollTimer = setInterval(() => {
      void this.requestState().catch(error => this.showFailure(error))
    }, 1000)
  }

  private stopPolling(): void {
    if (this.pollTimer !== undefined) clearInterval(this.pollTimer)
    this.pollTimer = undefined
  }

  private disconnect(): void {
    this.stopPolling()
    for (const unsubscribe of this.unsubscribers.splice(0)) unsubscribe()
    const socket = this.socket
    this.socket = undefined
    this.connected.set(false)
    if (socket) {
      void socket.close().catch(error => console.error('Could not close media bridge:', error))
    }
  }

  private showFailure(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    console.error('Android media bridge failed:', error)
    this.status.set(`Bridge error: ${message}`)
  }
}

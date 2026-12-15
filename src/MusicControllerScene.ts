import {
  Button,
  Column,
  Image,
  Row,
  Space,
  Stack,
  Text,
  TextField,
  TcpSocket,
  UIScene,
  state,
  type DesignTokenOverrides,
  type State,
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
  black: 0x000000,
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
  private readonly pairingOpacity = state(1)
  private readonly playerOpacity = state(0)
  private readonly pairingDisabled = state(false)
  private readonly playerDisabled = state(true)

  private socket: TcpSocket | undefined
  private readonly unsubscribers: Array<() => void> = []
  private pollTimer: ReturnType<typeof setInterval> | undefined
  private decoder = new TextDecoder()
  private incoming = ''

  protected override designToken(): DesignTokenOverrides {
    return {
      colors: {
        backgroundColor: colors.black,
        surfaceColor: colors.black,
        raisedSurfaceColor: colors.black,
        sunkenSurfaceColor: colors.black,
        focusColor: colors.accent,
        focusContainerColor: colors.black,
      },
      components: {
        button: {
          primary: {
            containerColor: colors.black,
            focusedContainerColor: colors.black,
            disabledContainerColor: colors.black,
            contentColor: colors.accent,
          },
          secondary: {
            containerColor: colors.black,
            focusedContainerColor: colors.black,
            disabledContainerColor: colors.black,
            contentColor: colors.text,
          },
          quiet: {
            containerColor: colors.black,
            focusedContainerColor: colors.black,
            disabledContainerColor: colors.black,
            contentColor: colors.text,
          },
        },
        textField: {
          containerColor: colors.black,
          focusedContainerColor: colors.black,
          disabledContainerColor: colors.black,
          contentColor: colors.text,
          placeholderColor: colors.muted,
          cursorColor: colors.accent,
        },
      },
    }
  }

  protected override onCreate(): void {
    this.container.registerSceneCleanup(() => this.disconnect())
  }

  protected override buildContent(): UI {
    this.setFocusWrapEnabled(true)
    return Stack({ gravity: 'center' }, [
      Column({ align: 'center', justify: 'center' }, [
        Text({ gravity: 'center', str: 'MUSIC CONTROLLER' }).style({
          width: 520,
          height: 28,
          fontSize: 20,
          textColor: colors.accent,
        }),
        Space(10),
        Stack({ gravity: 'center' }, [
          Image({ res: '@control-frame.svg' }).style({ width: 210, height: 42 }),
          TextField({
            bind: this.pairingPin,
            placeholder: '6-digit phone code',
            maxLength: 6,
            keyboardType: 'number',
          }).style({
            width: 206,
            height: 38,
            disabled: this.pairingDisabled,
            textColor: colors.text,
            placeholderColor: colors.muted,
          }),
        ]).style({ width: 210, height: 42, background: colors.black }),
        Space(8),
        outlinedButton({
          label: 'Connect',
          width: 132,
          height: 42,
          disabled: this.pairingDisabled,
          primary: true,
          onClick: () => this.runAction(() => this.connectToCompanion()),
        }),
        Space(8),
        Text({ gravity: 'center', str: this.status, maxLines: 2 }).style({
          width: 520,
          height: 34,
          fontSize: 13,
          textColor: colors.muted,
        }),
      ]).style({
        width: 540,
        height: 220,
        padding: 8,
        background: colors.black,
        opacity: this.pairingOpacity,
      }),
      Column({ align: 'center', justify: 'center' }, [
        Text({ gravity: 'center', str: 'MUSIC CONTROLLER' }).style({
          width: 520,
          height: 24,
          fontSize: 17,
          textColor: colors.accent,
        }),
        Space(4),
        Stack({ gravity: 'center' }, [
          Image({ res: '@now-playing-frame.svg' }).style({ width: 520, height: 74 }),
          Column({ align: 'center', justify: 'center' }, [
            Text({ gravity: 'center', str: this.trackTitle, maxLines: 1 }).style({
              width: 500,
              height: 27,
              fontSize: 21,
              textColor: colors.text,
            }),
            Text({ gravity: 'center', str: this.artist, maxLines: 1 }).style({
              width: 500,
              height: 20,
              fontSize: 15,
              textColor: colors.muted,
            }),
            Text({ gravity: 'center', str: this.appName, maxLines: 1 }).style({
              width: 500,
              height: 17,
              fontSize: 12,
              textColor: colors.accent,
            }),
          ]).style({ width: 512, height: 68, background: colors.black }),
        ]).style({ width: 520, height: 74, background: colors.black }),
        Space(6),
        Row({ align: 'center', justify: 'center' }, [
          outlinedButton({
            label: 'Previous',
            width: 130,
            height: 36,
            disabled: this.playerDisabled,
            onClick: () => this.runAction(() => this.sendCommand('previous')),
          }),
          Space(12),
          outlinedButton({
            label: this.playLabel,
            width: 130,
            height: 36,
            disabled: this.playerDisabled,
            primary: true,
            onClick: () => this.runAction(() => this.sendCommand('toggle')),
          }),
          Space(12),
          outlinedButton({
            label: 'Next',
            width: 130,
            height: 36,
            disabled: this.playerDisabled,
            onClick: () => this.runAction(() => this.sendCommand('next')),
          }),
        ]),
        Space(4),
        Row({ align: 'center', justify: 'center' }, [
          outlinedButton({
            label: 'Volume -',
            width: 130,
            height: 32,
            disabled: this.playerDisabled,
            onClick: () => this.runAction(() => this.sendCommand('volumeDown')),
          }),
          Space(12),
          outlinedButton({
            label: 'Volume +',
            width: 130,
            height: 32,
            disabled: this.playerDisabled,
            onClick: () => this.runAction(() => this.sendCommand('volumeUp')),
          }),
          Space(16),
          outlinedButton({
            label: 'Disconnect',
            width: 130,
            height: 32,
            disabled: this.playerDisabled,
            onClick: async () => this.disconnectFromCompanion(),
          }),
        ]),
      ]).style({
        width: 540,
        height: 220,
        padding: 4,
        background: colors.black,
        opacity: this.playerOpacity,
      }),
    ]).style({ width: 540, height: 220, background: colors.black })
  }

  private syncViewBindings(): void {
    const connected = this.connected.get()
    const busy = this.busy.get()
    this.pairingOpacity.set(connected ? 0 : 1)
    this.playerOpacity.set(connected ? 1 : 0)
    this.pairingDisabled.set(connected || busy)
    this.playerDisabled.set(!connected || busy)
  }

  private setConnected(connected: boolean): void {
    this.connected.set(connected)
    this.syncViewBindings()
  }

  private setBusy(busy: boolean): void {
    this.busy.set(busy)
    this.syncViewBindings()
  }

  private async runAction(action: () => Promise<void>): Promise<void> {
    if (this.busy.get()) return
    this.setBusy(true)
    try {
      await action()
    } catch (error) {
      if (!this.connected.get()) this.disconnect()
      this.showFailure(error)
    } finally {
      this.setBusy(false)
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
        this.setConnected(false)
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
        this.setConnected(false)
        this.status.set(message.error ?? 'Pairing code rejected')
        return
      }
      this.setConnected(true)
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
    this.setConnected(false)
    if (socket) {
      void socket.close().catch(error => console.error('Could not close media bridge:', error))
    }
  }

  private showFailure(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    console.error('Android media bridge failed:', error)
    this.status.set(`Bridge error: ${message}`)
  }

  private disconnectFromCompanion(): void {
    this.disconnect()
    this.status.set('Disconnected. Enter the phone code to connect again.')
  }
}

function outlinedButton(options: {
  label: string | State<string>
  width: number
  height: number
  disabled: State<boolean>
  primary?: boolean
  onClick: () => void | Promise<void>
}): UI {
  const { label, width, height, disabled, primary, onClick } = options
  return Stack({ gravity: 'center' }, [
    Image({ res: '@control-frame.svg' }).style({ width, height }),
    Button({ label, disabled }).design({ kind: primary ? 'primary' : 'quiet' })
      .style({
        width: width - 4,
        height: height - 4,
        background: colors.black,
        borderRadius: 8,
      })
      .onClick(() => {
        void onClick()
      }),
  ]).style({ width, height, background: colors.black })
}

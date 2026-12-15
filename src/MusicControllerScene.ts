import {
  Button,
  Column,
  Image,
  Space,
  Stack,
  Text,
  TextField,
  TcpSocket,
  UIScene,
  speechRecognition,
  storage,
  state,
  type DesignTokenOverrides,
  type SpeechError,
  type SpeechSession,
  type State,
  type UI,
} from 'rapp'

type BridgeCommand = 'previous' | 'toggle' | 'next' | 'volumeUp' | 'volumeDown'

interface BridgeMessage {
  type?: string
  ok?: boolean
  title?: string
  artist?: string
  app?: string
  playing?: boolean
  error?: string
}

type PendingSpeechEvent =
  | { kind: 'state'; session: SpeechSession }
  | { kind: 'error'; error: SpeechError }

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
  private readonly playbackStatus = state('Paused')
  private readonly feedback = state('Slide or click to control • Long press for voice')
  private readonly connected = state(false)
  private readonly busy = state(false)
  private readonly tutorialVisible = state(false)
  private readonly tutorialOpacity = state(0)
  private readonly pairingOpacity = state(1)
  private readonly playerOpacity = state(0)
  private readonly pairingDisabled = state(false)

  private socket: TcpSocket | undefined
  private readonly bridgeUnsubscribers: Array<() => void> = []
  private readonly speechUnsubscribers: Array<() => void> = []
  private tutorialPreference: Promise<void> = Promise.resolve()
  private hasSeenGestureTutorial = false
  private startingVoice = false
  private voiceSessionId: string | undefined
  private finishingVoiceSession = false
  private voiceGeneration = 0
  private readonly pendingSpeechEvents: PendingSpeechEvent[] = []
  private commandQueue: Promise<void> = Promise.resolve()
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
    this.tutorialPreference = this.loadTutorialPreference()
    this.speechUnsubscribers.push(
      speechRecognition.onState(session => this.handleSpeechState(session)),
      speechRecognition.onError(error => this.handleSpeechError(error)),
    )
    this.container.registerSceneCleanup(() => {
      this.disconnect()
      this.stopSpeechRecognition()
      for (const unsubscribe of this.speechUnsubscribers.splice(0)) unsubscribe()
    })
  }

  protected override buildContent(): UI {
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
        Text({ gravity: 'center', str: 'NOW PLAYING' }).style({
          width: 508,
          height: 22,
          fontSize: 18,
          textColor: colors.accent,
        }),
        Space(4),
        Stack({ gravity: 'center' }, [
          Image({ res: '@now-playing-frame.svg' }).style({ width: 508, height: 176 }),
          Column({ align: 'center', justify: 'center' }, [
            Text({ gravity: 'center', str: this.trackTitle, maxLines: 1 }).style({
              width: 488,
              height: 34,
              fontSize: 26,
              textColor: colors.text,
            }),
            Text({ gravity: 'center', str: this.artist, maxLines: 1 }).style({
              width: 488,
              height: 28,
              fontSize: 22,
              textColor: colors.muted,
            }),
            Text({ gravity: 'center', str: this.appName, maxLines: 1 }).style({
              width: 488,
              height: 24,
              fontSize: 18,
              textColor: colors.accent,
            }),
            Text({ gravity: 'center', str: this.playbackStatus }).style({
              width: 488,
              height: 22,
              fontSize: 18,
              textColor: colors.muted,
            }),
            Text({ gravity: 'center', str: this.feedback, maxLines: 1 }).style({
              width: 488,
              height: 24,
              fontSize: 18,
              textColor: colors.accent,
            }),
          ]).style({ width: 496, height: 166, background: colors.black }),
        ]).style({ width: 508, height: 176, background: colors.black }),
      ]).style({
        width: 508,
        height: 204,
        background: colors.black,
        opacity: this.playerOpacity,
      }),
      Column({ align: 'center', justify: 'center' }, [
        Text({ gravity: 'center', str: 'TEMPLE CONTROLS' }).style({
          width: 508,
          height: 22,
          fontSize: 18,
          textColor: colors.accent,
        }),
        Space(4),
        Stack({ gravity: 'center' }, [
          Image({ res: '@now-playing-frame.svg' }).style({ width: 508, height: 176 }),
          Column({ align: 'center', justify: 'center' }, [
            Text({ gravity: 'center', str: 'Slide Forward — Next song' }).style({
              width: 488,
              height: 30,
              fontSize: 21,
              textColor: colors.text,
            }),
            Text({ gravity: 'center', str: 'Slide Back — Previous song' }).style({
              width: 488,
              height: 30,
              fontSize: 21,
              textColor: colors.text,
            }),
            Text({ gravity: 'center', str: 'Click — Play / Pause' }).style({
              width: 488,
              height: 30,
              fontSize: 21,
              textColor: colors.text,
            }),
            Text({ gravity: 'center', str: 'Long press, then say: Next, Previous, Pause, Volume up/down', maxLines: 2 }).style({
              width: 488,
              height: 48,
              fontSize: 18,
              textColor: colors.muted,
            }),
          ]).style({ width: 496, height: 166, background: colors.black }),
        ]).style({ width: 508, height: 176, background: colors.black }),
      ]).style({
        width: 508,
        height: 204,
        background: colors.black,
        opacity: this.tutorialOpacity,
      }),
    ])
      .style({
        width: 540,
        height: 220,
        background: colors.black,
        focusable: this.connected,
      })
      .onEvent('wheel', event => this.handleWheel(event.deltaX ?? 0, event.deltaY ?? 0))
      .onClick(() => this.handleTempleClick())
      .onEvent('longPress', () => {
        void this.startVoiceRecognition()
      })
  }

  private syncViewBindings(): void {
    const connected = this.connected.get()
    const busy = this.busy.get()
    this.pairingOpacity.set(connected ? 0 : 1)
    this.playerOpacity.set(connected ? 1 : 0)
    this.pairingDisabled.set(connected || busy)
  }

  private handleWheel(deltaX: number, deltaY: number): void {
    if (!this.connected.get() || this.tutorialVisible.get()) return

    const useVertical = Math.abs(deltaY) >= Math.abs(deltaX) && deltaY !== 0
    const delta = useVertical ? deltaY : deltaX
    if (delta === 0) return

    if (delta > 0) this.enqueueCommand('next', 'Next track')
    else this.enqueueCommand('previous', 'Previous track')
  }

  private handleTempleClick(): void {
    if (!this.connected.get()) return
    if (this.tutorialVisible.get()) {
      void this.dismissGestureTutorial()
      return
    }
    this.enqueueCommand('toggle', 'Toggled playback')
  }

  private enqueueCommand(action: BridgeCommand, message: string): void {
    this.commandQueue = this.commandQueue.then(async () => {
      try {
        await this.sendCommand(action)
        this.feedback.set(message)
      } catch (error) {
        this.showCommandFailure(error)
      }
    })
  }

  private async dismissGestureTutorial(): Promise<void> {
    this.setTutorialVisible(false)
    this.hasSeenGestureTutorial = true
    this.feedback.set('Tutorial dismissed')
    try {
      await storage.set('hasSeenGestureTutorial', true)
    } catch (error) {
      console.error('Could not save gesture tutorial preference:', error)
      this.feedback.set('Tutorial hidden; preference could not be saved')
    }
  }

  private async loadTutorialPreference(): Promise<void> {
    try {
      this.hasSeenGestureTutorial = (await storage.get('hasSeenGestureTutorial')) === true
    } catch (error) {
      console.error('Could not load gesture tutorial preference:', error)
      this.status.set('Tutorial preference could not be loaded')
    }
  }

  private async startVoiceRecognition(): Promise<void> {
    if (!this.connected.get() || this.startingVoice || this.voiceSessionId) return

    this.startingVoice = true
    this.pendingSpeechEvents.length = 0
    const generation = ++this.voiceGeneration
    this.feedback.set('Starting voice input...')

    try {
      const capabilities = await speechRecognition.capabilities()
      if (!capabilities.available || capabilities.sources.length === 0) {
        this.feedback.set('Voice recognition is unavailable')
        return
      }

      const source = capabilities.sources.includes('glasses')
        ? 'glasses'
        : capabilities.defaultSource
      const session = await speechRecognition.start({ source, language: 'en-US' })
      if (generation !== this.voiceGeneration || !this.connected.get()) {
        await speechRecognition.cancel(session.sessionId)
        return
      }

      this.voiceSessionId = session.sessionId
      this.feedback.set('Listening... say a command')
      const earlyEvents = this.pendingSpeechEvents.splice(0)
        .filter(event => event.kind === 'state'
          ? event.session.sessionId === session.sessionId
          : event.error.sessionId === session.sessionId)
      const earlyError = earlyEvents.find((event): event is Extract<PendingSpeechEvent, { kind: 'error' }> => event.kind === 'error')
      const completed = earlyEvents.some(event => event.kind === 'state' && event.session.state === 'completed')
      const cancelled = earlyEvents.some(event => event.kind === 'state' && event.session.state === 'cancelled')

      if (earlyError) {
        this.handleSpeechError(earlyError.error)
      } else if (session.state === 'completed' || completed) {
        await this.finishVoiceSession(session.sessionId)
      } else if (session.state === 'cancelled' || cancelled) {
        this.voiceSessionId = undefined
        this.feedback.set('Voice input cancelled')
      }
    } catch (error) {
      if (generation === this.voiceGeneration) {
        console.error('Speech recognition failed:', error)
        this.feedback.set('Voice unavailable or microphone permission denied')
      }
    } finally {
      if (generation === this.voiceGeneration) this.startingVoice = false
    }
  }

  private handleSpeechState(session: SpeechSession): void {
    if (session.sessionId !== this.voiceSessionId) {
      if (this.startingVoice) this.pendingSpeechEvents.push({ kind: 'state', session })
      return
    }

    if (session.state === 'completed') {
      void this.finishVoiceSession(session.sessionId)
    } else if (session.state === 'cancelled') {
      this.voiceSessionId = undefined
      this.feedback.set('Voice input cancelled')
    }
  }

  private handleSpeechError(error: SpeechError): void {
    if (error.sessionId !== this.voiceSessionId) {
      if (this.startingVoice) this.pendingSpeechEvents.push({ kind: 'error', error })
      return
    }

    this.voiceSessionId = undefined
    console.error('Speech recognition error:', error.message)
    this.feedback.set('Voice recognition failed')
  }

  private async finishVoiceSession(sessionId: string): Promise<void> {
    if (this.finishingVoiceSession || this.voiceSessionId !== sessionId) return
    this.finishingVoiceSession = true
    try {
      const result = await speechRecognition.finish(sessionId)
      if (this.voiceSessionId !== sessionId) return
      this.voiceSessionId = undefined
      const command = voiceCommandFromText(result.text)
      if (command) {
        this.enqueueCommand(command.action, `Voice: ${command.label}`)
      } else {
        this.feedback.set('No matching voice command')
      }
    } catch (error) {
      this.voiceSessionId = undefined
      const message = error instanceof Error ? error.message : String(error)
      console.error('Could not finish speech recognition:', error)
      this.feedback.set(message.includes('ASR_NO_SPEECH') ? 'No speech heard' : 'Voice recognition failed')
    } finally {
      this.finishingVoiceSession = false
    }
  }

  private stopSpeechRecognition(): void {
    this.voiceGeneration++
    this.startingVoice = false
    this.pendingSpeechEvents.length = 0
    const sessionId = this.voiceSessionId
    this.voiceSessionId = undefined
    if (sessionId) {
      void speechRecognition.cancel(sessionId).catch(error => {
        console.error('Could not cancel speech recognition:', error)
      })
    }
  }

  private showCommandFailure(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error)
    console.error('Media command failed:', error)
    this.feedback.set(`Command failed: ${message}`)
  }

  private setConnected(connected: boolean): void {
    this.connected.set(connected)
    if (!connected) this.setTutorialVisible(false)
    this.syncViewBindings()
  }

  private setTutorialVisible(visible: boolean): void {
    this.tutorialVisible.set(visible)
    this.tutorialOpacity.set(visible ? 1 : 0)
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
    await this.tutorialPreference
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
    this.bridgeUnsubscribers.push(
      socket.onData(data => this.receive(data)),
      socket.onError(error => this.showFailure(error)),
      socket.onClose(() => {
        const wasConnected = this.connected.get()
        this.setConnected(false)
        this.stopPolling()
        this.stopSpeechRecognition()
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

  private async sendCommand(action: BridgeCommand): Promise<void> {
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
      this.feedback.set('Slide or click to control • Long press for voice')
      this.startPolling()
      void this.requestState().catch(error => this.showFailure(error))
      if (!this.hasSeenGestureTutorial) this.setTutorialVisible(true)
      return
    }

    if (message.type === 'error') {
      this.feedback.set(message.error ?? 'Companion request failed')
      return
    }

    if (message.type === 'state') {
      if (!message.ok) {
        this.trackTitle.set('No active music session')
        this.artist.set('')
        this.appName.set('')
        this.playbackStatus.set('Paused')
        this.feedback.set(message.error ?? 'Start playback in a music app')
        return
      }
      this.trackTitle.set(message.title || 'Unknown track')
      this.artist.set(message.artist || 'Unknown artist')
      this.appName.set(message.app || '')
      this.playbackStatus.set(message.playing ? 'Playing' : 'Paused')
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
    this.stopSpeechRecognition()
    for (const unsubscribe of this.bridgeUnsubscribers.splice(0)) unsubscribe()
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

}

function voiceCommandFromText(text: string): { action: BridgeCommand; label: string } | undefined {
  const phrase = text.toLowerCase().trim().replace(/[.,!?]/g, '').replace(/\s+/g, ' ')
  const commands: Record<string, { action: BridgeCommand; label: string }> = {
    next: { action: 'next', label: 'Next track' },
    'next song': { action: 'next', label: 'Next track' },
    skip: { action: 'next', label: 'Next track' },
    previous: { action: 'previous', label: 'Previous track' },
    'previous song': { action: 'previous', label: 'Previous track' },
    back: { action: 'previous', label: 'Previous track' },
    'go back': { action: 'previous', label: 'Previous track' },
    play: { action: 'toggle', label: 'Toggled playback' },
    pause: { action: 'toggle', label: 'Toggled playback' },
    resume: { action: 'toggle', label: 'Toggled playback' },
    stop: { action: 'toggle', label: 'Toggled playback' },
    'volume up': { action: 'volumeUp', label: 'Volume up' },
    louder: { action: 'volumeUp', label: 'Volume up' },
    'volume down': { action: 'volumeDown', label: 'Volume down' },
    quieter: { action: 'volumeDown', label: 'Volume down' },
    softer: { action: 'volumeDown', label: 'Volume down' },
  }
  return commands[phrase]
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

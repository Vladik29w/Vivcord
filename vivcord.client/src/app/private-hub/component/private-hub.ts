import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  ViewChild,
  effect,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { KlipyComponent } from '../../shared/messaging/klipy/component/klipy';
import { MessageReactionsComponent } from '../../shared/messaging/reactions/component/message-reactions';
import { MessageReactionsService } from '../../shared/messaging/reactions/service/message-reactions.service';
import { MessageReactionEvent } from '../../shared/messaging/service/messaging.service';
import { VoiceCallStore } from '../../voice-chat/store/voice-call.store';
import { PrivateHubStore } from '../store/private-hub.store';

@Component({
  selector: 'app-private-hub',
  standalone: true,
  imports: [KlipyComponent, MessageReactionsComponent],
  providers: [PrivateHubStore],
  templateUrl: './private-hub.html',
  styleUrl: './private-hub.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PrivateHubComponent {
  @ViewChild('messagesViewport') private messagesViewport?: ElementRef<HTMLElement>;
  @ViewChild('msgInput') private msgInput?: ElementRef<HTMLInputElement>;

  public readonly store = inject(PrivateHubStore);
  public readonly voiceCallStore = inject(VoiceCallStore);
  public readonly reactionsService = inject(MessageReactionsService);

  public readonly usernameParam = input<string | undefined>(undefined, { alias: 'username' });

  // Local ephemeral draft state automatically resets when switching conversations
  public readonly messageText = linkedSignal({
    source: () => this.store.conversationId(),
    computation: () => '',
  });
  public readonly selectedFile = linkedSignal<string | null, File | null>({
    source: () => this.store.conversationId(),
    computation: () => null,
  });
  public readonly showGifPicker = linkedSignal({
    source: () => this.store.conversationId(),
    computation: () => false,
  });

  private lastMessageCount = 0;
  private lastConversationId: string | null = null;

  constructor() {
    this.store.loadChat(this.usernameParam);

    effect(() => {
      this.usernameParam();
      this.reactionsService.closePicker();
    });

    effect(() => {
      const count = this.store.messageCount();
      const convId = this.store.conversationId();
      if (convId !== this.lastConversationId || count !== this.lastMessageCount) {
        this.lastConversationId = convId;
        this.lastMessageCount = count;
        this.scrollToBottom();
      }
    });
  }

  public onReactionEvent(event: MessageReactionEvent): void {
    this.store.applyReactionEvent(event);
  }

  public toggleCall(): void {
    this.voiceCallStore.toggleCall({
      conversationId: this.store.conversationId(),
      title: this.store.targetDisplayName() ?? '',
    });
  }

  public formatMessageTime(timestamp?: string | Date): string {
    if (!timestamp) {
      return new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
    const d = new Date(timestamp);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  public onFileSelected(event: Event): void {
    const inputEl = event.target as HTMLInputElement;
    this.selectedFile.set(inputEl.files?.[0] ?? null);
    inputEl.value = '';
  }

  public clearFile(): void {
    this.selectedFile.set(null);
  }

  public toggleGifPicker(): void {
    this.showGifPicker.update(v => !v);
  }

  public closeGifPicker(): void {
    this.showGifPicker.set(false);
  }

  public sendGif(gifUrl: string): void {
    if (this.store.sendGif(gifUrl)) {
      this.showGifPicker.set(false);
    }
  }

  public send(text?: string): void {
    const rawText = text !== undefined ? text : this.messageText();
    const file = this.selectedFile();

    if (!this.store.send({ text: rawText, file })) {
      return;
    }

    this.messageText.set('');
    this.selectedFile.set(null);
    if (this.msgInput?.nativeElement) {
      this.msgInput.nativeElement.value = '';
    }
  }

  public scrollToBottom(smooth = false): void {
    setTimeout(() => {
      const el = this.messagesViewport?.nativeElement;
      if (!el) return;
      if (typeof el.scrollTo === 'function') {
        el.scrollTo({
          top: el.scrollHeight,
          behavior: smooth ? 'smooth' : 'instant',
        });
      } else {
        el.scrollTop = el.scrollHeight;
      }
    }, 50);
  }
}

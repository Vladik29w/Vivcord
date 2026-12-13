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
import { GroupHubStore } from '../store/group-hub.store';

@Component({
  selector: 'app-group-hub',
  standalone: true,
  imports: [KlipyComponent, MessageReactionsComponent],
  providers: [GroupHubStore],
  templateUrl: './group-hub.html',
  styleUrl: './group-hub.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:keydown.escape)': 'onEscapeKey()',
  },
})
export class GroupHubComponent {
  @ViewChild('messagesViewport') private messagesViewport?: ElementRef<HTMLElement>;
  @ViewChild('msgInput') private msgInput?: ElementRef<HTMLInputElement>;

  public readonly store = inject(GroupHubStore);
  public readonly voiceCallStore = inject(VoiceCallStore);
  public readonly reactionsService = inject(MessageReactionsService);

  public readonly groupIdParam = input<string | undefined>(undefined, { alias: 'groupId' });

  // Local ephemeral UI draft state resets automatically when switching groups
  public readonly messageText = linkedSignal({
    source: () => this.store.groupId(),
    computation: () => '',
  });
  public readonly selectedFile = linkedSignal<string | null, File | null>({
    source: () => this.store.groupId(),
    computation: () => null,
  });
  public readonly showGifPicker = linkedSignal({
    source: () => this.store.groupId(),
    computation: () => false,
  });
  public readonly isMembersModalOpen = linkedSignal({
    source: () => this.store.groupId(),
    computation: () => false,
  });
  public readonly inviteNickname = linkedSignal<
    { groupId: string | null; success: string | null },
    string
  >({
    source: () => ({
      groupId: this.store.groupId(),
      success: this.store.addMemberSuccess(),
    }),
    computation: (curr, prev) => {
      if (!prev || curr.groupId !== prev.source.groupId || curr.success) {
        return '';
      }
      return prev.value;
    },
  });

  private lastMessageCount = 0;
  private lastGroupId: string | null = null;

  constructor() {
    this.store.loadGroup(this.groupIdParam);

    effect(() => {
      this.groupIdParam();
      this.reactionsService.closePicker();
    });

    effect(() => {
      const count = this.store.messageCount();
      const gId = this.store.groupId();
      if (gId !== this.lastGroupId || count !== this.lastMessageCount) {
        this.lastGroupId = gId;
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
      conversationId: this.store.groupId(),
      title: this.store.groupTitle(),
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
    const gId = this.store.groupId() ?? undefined;
    if (this.store.sendGif(gifUrl, gId)) {
      this.showGifPicker.set(false);
    }
  }

  public send(text?: string): void {
    const rawText = text !== undefined ? text : this.messageText();
    const file = this.selectedFile();
    const gId = this.store.groupId() ?? undefined;

    if (!this.store.send({ text: rawText, file, groupId: gId })) {
      return;
    }

    this.messageText.set('');
    this.selectedFile.set(null);
    if (this.msgInput?.nativeElement) {
      this.msgInput.nativeElement.value = '';
    }
  }

  public onEscapeKey(): void {
    if (this.isMembersModalOpen()) {
      this.closeMembersModal();
    }
  }

  public openMembersModal(): void {
    this.store.clearMemberFeedback();
    this.inviteNickname.set('');
    this.isMembersModalOpen.set(true);
    this.store.reloadGroup();
  }

  public closeMembersModal(): void {
    this.isMembersModalOpen.set(false);
    this.inviteNickname.set('');
    this.store.clearMemberFeedback();
  }

  public addMember(userName?: string): void {
    const rawName = userName !== undefined ? userName : this.inviteNickname();
    this.store.inviteMember(rawName);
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

import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  EventEmitter,
  Input,
  OnDestroy,
  Output,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { PickerComponent } from '@ctrl/ngx-emoji-mart';
import { EmojiEvent } from '@ctrl/ngx-emoji-mart/ngx-emoji';
import { MessageDTO, MessageReactionDTO } from '../../dto/message.dto';
import { MessageReactionEvent } from '../../service/messaging.service';
import { MessageReactionsService } from '../service/message-reactions.service';
import { ThemeService } from '../../../../shared/services/theme.service';
import { ToastService } from '../../../../shared/toast/service/toast.service';

export interface GroupedReaction {
  emoji: string;
  count: number;
  userIds: string[];
  reactedByMe: boolean;
  tooltip: string;
}

@Component({
  selector: 'app-message-reactions',
  standalone: true,
  imports: [PickerComponent],
  templateUrl: './message-reactions.html',
  styleUrl: './message-reactions.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:keydown.escape)': 'onEscapeKey()',
    '(document:click)': 'onDocumentClick($event)',
  },
})
export class MessageReactionsComponent implements OnDestroy {
  private readonly reactionsService = inject(MessageReactionsService);
  private readonly themeService = inject(ThemeService);
  private readonly toastService = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  private readonly messageSignal = signal<MessageDTO | null>(null);
  private readonly conversationIdSignal = signal<string | null>(null);
  private readonly currentUserIdSignal = signal<string | undefined>(undefined);
  private readonly userNamesSignal = signal<ReadonlyMap<string, string>>(new Map());
  private readonly disabledSignal = signal<boolean>(false);

  @Input({ required: true })
  public set message(value: MessageDTO) {
    this.messageSignal.set(value);
  }

  @Input()
  public set conversationId(value: string | null) {
    this.conversationIdSignal.set(value);
  }

  @Input()
  public set currentUserId(value: string | undefined) {
    this.currentUserIdSignal.set(value);
  }

  @Input()
  public set userNames(value: ReadonlyMap<string, string>) {
    this.userNamesSignal.set(value ?? new Map());
  }

  @Input()
  public set disabled(value: boolean) {
    this.disabledSignal.set(value);
  }

  @Output()
  public readonly reactionApplied = new EventEmitter<MessageReactionEvent>();

  public readonly isDarkMode = computed(() => this.themeService.theme() === 'dark');

  public readonly canReact = computed(() => {
    const msg = this.messageSignal();
    return (
      !!msg &&
      !this.disabledSignal() &&
      !!this.currentUserIdSignal() &&
      this.reactionsService.canReactToMessage(msg, this.conversationIdSignal())
    );
  });

  public readonly isPending = computed(() => {
    const msg = this.messageSignal();
    return !!msg && this.reactionsService.isPending(msg.id);
  });

  public readonly isPickerOpen = computed(() => {
    const msg = this.messageSignal();
    return !!msg && this.reactionsService.activePickerMessageId() === msg.id;
  });

  public readonly pickerPosition = computed(() => this.reactionsService.pickerPosition());

  public readonly myReaction = computed<string | null>(() => {
    const msg = this.messageSignal();
    const myId = this.currentUserIdSignal()?.toLowerCase();
    if (!msg || !myId) return null;
    const reactions = msg.reactions ?? [];
    const own = reactions.find(r => r.userId.toLowerCase() === myId);
    return own?.reaction ?? null;
  });

  public readonly groupedReactions = computed<GroupedReaction[]>(() => {
    const msg = this.messageSignal();
    const reactions: MessageReactionDTO[] = msg?.reactions ?? [];
    if (reactions.length === 0) return [];

    const myId = this.currentUserIdSignal()?.toLowerCase();
    const namesMap = this.userNamesSignal();
    const interactive = this.canReact();

    const groups = new Map<string, { userIds: string[]; reactedByMe: boolean }>();

    for (const r of reactions) {
      if (!r.reaction) continue;
      const normalizedUserId = r.userId.toLowerCase();
      const isMine = !!myId && normalizedUserId === myId;
      const existing = groups.get(r.reaction);

      if (existing) {
        existing.userIds.push(r.userId);
        if (isMine) existing.reactedByMe = true;
      } else {
        groups.set(r.reaction, {
          userIds: [r.userId],
          reactedByMe: isMine,
        });
      }
    }

    const result: GroupedReaction[] = [];
    for (const [emoji, data] of groups.entries()) {
      const displayNames = data.userIds.map(id => {
        const lower = id.toLowerCase();
        if (myId && lower === myId) return 'You';
        return namesMap.get(lower) || 'User';
      });

      const namesLabel = displayNames.join(', ');
      const actionHint = interactive
        ? data.reactedByMe
          ? ' — click to remove'
          : ' — click to react'
        : '';

      result.push({
        emoji,
        count: data.userIds.length,
        userIds: data.userIds,
        reactedByMe: data.reactedByMe,
        tooltip: `${namesLabel}${actionHint}`,
      });
    }

    return result;
  });

  public ngOnDestroy(): void {
    if (this.isPickerOpen()) {
      this.reactionsService.closePicker();
    }
  }

  public openPicker(event: MouseEvent): void {
    event.stopPropagation();

    const msg = this.messageSignal();
    if (!msg || !this.canReact() || this.isPending()) {
      return;
    }

    const trigger = event.currentTarget as HTMLElement | null;
    if (!trigger) return;

    this.reactionsService.openPicker(msg.id, trigger);
  }

  public onEscapeKey(): void {
    if (this.isPickerOpen()) {
      this.reactionsService.closePicker();
    }
  }

  public onDocumentClick(event: MouseEvent): void {
    if (!this.isPickerOpen()) return;
    const target = event.target as HTMLElement | null;
    if (!target?.closest('.reaction-picker-popover, .btn-add-reaction')) {
      this.reactionsService.closePicker();
    }
  }

  public onEmojiSelected(event: EmojiEvent): void {
    const emoji = event.emoji?.native;
    this.reactionsService.closePicker();

    if (!emoji || !this.canReact()) return;

    if (this.myReaction() === emoji) {
      this.removeOwnReaction();
      return;
    }

    this.setReaction(emoji);
  }

  public onBadgeClick(group: GroupedReaction): void {
    if (!this.canReact() || this.isPending()) return;

    if (group.reactedByMe) {
      this.removeOwnReaction();
    } else {
      this.setReaction(group.emoji);
    }
  }

  public setReaction(emoji: string): void {
    const msg = this.messageSignal();
    const convId = msg?.conversationId || msg?.groupId || this.conversationIdSignal();
    const myId = this.currentUserIdSignal();

    if (!msg || !convId || !myId || !this.canReact() || this.isPending()) return;

    const previousReaction = this.myReaction();
    this.reactionsService.setPending(msg.id, true);
    this.reactionApplied.emit({ messageId: msg.id, userId: myId, reaction: emoji });

    this.reactionsService
      .reactToMessage(convId, msg.id, emoji)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.reactionsService.setPending(msg.id, false))
      )
      .subscribe({
        error: err => {
          console.error('[MessageReactionsComponent] Failed to add reaction:', err);
          this.reactionApplied.emit({
            messageId: msg.id,
            userId: myId,
            reaction: previousReaction,
          });
          this.toastService.show({
            title: 'Reaction failed',
            message: 'Could not add reaction to the message.',
            type: 'error',
          });
        },
      });
  }

  public removeOwnReaction(): void {
    const msg = this.messageSignal();
    const convId = msg?.conversationId || msg?.groupId || this.conversationIdSignal();
    const myId = this.currentUserIdSignal();
    const previousReaction = this.myReaction();

    if (!msg || !convId || !myId || !previousReaction || !this.canReact() || this.isPending()) return;

    this.reactionsService.setPending(msg.id, true);
    this.reactionApplied.emit({ messageId: msg.id, userId: myId, reaction: null });

    this.reactionsService
      .removeReactionFromMessage(convId, msg.id)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.reactionsService.setPending(msg.id, false))
      )
      .subscribe({
        error: err => {
          console.error('[MessageReactionsComponent] Failed to remove reaction:', err);
          this.reactionApplied.emit({
            messageId: msg.id,
            userId: myId,
            reaction: previousReaction,
          });
          this.toastService.show({
            title: 'Reaction failed',
            message: 'Could not remove reaction from the message.',
            type: 'error',
          });
        },
      });
  }
}

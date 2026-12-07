import { Injectable, signal, untracked } from '@angular/core';
import { Observable, from } from 'rxjs';
import { HubConnectionState } from '@microsoft/signalr';
import { MessagingService, MessageReactionEvent } from '../../service/messaging.service';
import { MessageDTO, MessageReactionDTO } from '../../dto/message.dto';
import { HubResult } from '../../../../group-hub/dto/conversation.dto';

export interface ReactionPickerPosition {
  top: number;
  left: number;
}

@Injectable({
  providedIn: 'root',
})
export class MessageReactionsService extends MessagingService {
  public readonly activePickerMessageId = signal<string | null>(null);
  public readonly pickerPosition = signal<ReactionPickerPosition | null>(null);
  private readonly pendingMessageIds = signal<ReadonlySet<string>>(new Set());

  public canReactToMessage(msg: MessageDTO, fallbackConversationId?: string | null): boolean {
    const convId = msg.conversationId || msg.groupId || fallbackConversationId;
    return (
      msg.status === 'sent' &&
      /^\d+$/.test(msg.id) &&
      !!convId &&
      /^\d+$/.test(convId)
    );
  }

  public isPending(messageId: string): boolean {
    return this.pendingMessageIds().has(messageId);
  }

  public setPending(messageId: string, pending: boolean): void {
    this.pendingMessageIds.update(current => {
      const next = new Set(current);
      if (pending) {
        next.add(messageId);
      } else {
        next.delete(messageId);
      }
      return next;
    });
  }

  public openPicker(messageId: string, triggerElement: HTMLElement): void {
    if (this.activePickerMessageId() === messageId) {
      this.closePicker();
      return;
    }

    const rect = triggerElement.getBoundingClientRect();
    const pickerWidth = 310;
    const pickerHeight = 370;
    const gap = 8;
    const margin = 12;

    let left = rect.right + gap;
    if (left + pickerWidth > window.innerWidth - margin) {
      left = Math.max(margin, rect.left - pickerWidth - gap);
    }
    if (left + pickerWidth > window.innerWidth - margin) {
      left = Math.max(margin, window.innerWidth - pickerWidth - margin);
    }

    let top = rect.top - 16;
    if (top + pickerHeight > window.innerHeight - margin) {
      top = Math.max(margin, window.innerHeight - pickerHeight - margin);
    }
    if (top < margin) {
      top = margin;
    }

    this.activePickerMessageId.set(messageId);
    this.pickerPosition.set({ top, left });
  }

  public closePicker(): void {
    if (untracked(this.activePickerMessageId) !== null) {
      this.activePickerMessageId.set(null);
      this.pickerPosition.set(null);
    }
  }

  public reactToMessage(
    conversationId: string,
    messageId: string,
    reaction: string
  ): Observable<void> {
    if (this._hubConnection?.state === HubConnectionState.Connected) {
      return from(
        this.invokeReactionHub(
          'ReactToMessage',
          String(conversationId),
          String(messageId),
          reaction
        )
      );
    }

    return this._http.post<void>(
      `${this._apiUrl}/MessageReacting/${encodeURIComponent(conversationId)}/${encodeURIComponent(messageId)}/reaction`,
      { reaction },
      { withCredentials: true }
    );
  }

  public removeReactionFromMessage(
    conversationId: string,
    messageId: string
  ): Observable<void> {
    if (this._hubConnection?.state === HubConnectionState.Connected) {
      return from(
        this.invokeReactionHub(
          'RemoveReactionFromMessage',
          String(conversationId),
          String(messageId)
        )
      );
    }

    return this._http.delete<void>(
      `${this._apiUrl}/MessageReacting/${encodeURIComponent(conversationId)}/${encodeURIComponent(messageId)}/reaction`,
      { withCredentials: true }
    );
  }

  public applyReactionEvent(
    messages: MessageDTO[],
    event: MessageReactionEvent
  ): MessageDTO[] {
    const normalizedUserId = event.userId.toLowerCase();

    return messages.map(msg => {
      if (msg.id !== event.messageId) {
        return msg;
      }

      const existing: MessageReactionDTO[] = msg.reactions ? [...msg.reactions] : [];
      const index = existing.findIndex(r => r.userId.toLowerCase() === normalizedUserId);

      if (event.reaction === null) {
        if (index !== -1) {
          existing.splice(index, 1);
        }
      } else if (index !== -1) {
        existing[index] = {
          ...existing[index],
          reaction: event.reaction,
          createdAt: new Date().toISOString(),
        };
      } else {
        existing.push({
          userId: event.userId,
          reaction: event.reaction,
          createdAt: new Date().toISOString(),
        });
      }

      return {
        ...msg,
        reactions: existing,
        reaction: existing[0]?.reaction ?? null,
      };
    });
  }

  private async invokeReactionHub(methodName: string, ...args: unknown[]): Promise<void> {
    const res = await this.invokeHub<HubResult<unknown> | void>(methodName, ...args);
    if (res && typeof res === 'object' && res.isError) {
      throw new Error(res.firstError?.description || 'Reaction update failed');
    }
  }
}

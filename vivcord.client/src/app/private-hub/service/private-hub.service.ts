import { Injectable } from '@angular/core';
import { Observable, Subject, from, map, catchError, of } from 'rxjs';
import { HubConnection, HubConnectionState } from '@microsoft/signalr';
import { MessagingService, UserStatusEvent } from '../../shared/messaging/service/messaging.service';
import { UserProfileDTO } from '../../profile/dto/profile.dto';
import { ConversationDTO, HubResult } from '../../group-hub/dto/conversation.dto';

export type { UserProfileDTO, UserStatusEvent };//maybe delete

export interface MessageReactionEvent {
  messageId: string;
  reaction: string | null;
}

@Injectable({
  providedIn: 'root',
})
export class PrivateHubService extends MessagingService {
  private static readonly _sharedReactionUpdated$ = new Subject<MessageReactionEvent>();
  private static _registeredReactionConnection?: HubConnection;

  public get reactionUpdated$(): Subject<MessageReactionEvent> {
    return PrivateHubService._sharedReactionUpdated$;
  }

  public override connectToHub(): void {
    super.connectToHub('/hubs/chat');
    this.registerReactionHandlers();
  }

  private registerReactionHandlers(): void {
    const conn = this._hubConnection;
    if (!conn || PrivateHubService._registeredReactionConnection === conn) {
      return;
    }
    PrivateHubService._registeredReactionConnection = conn;

    conn.on('ReceiveReaction', (messageId: string | number, reaction: string) => {
      PrivateHubService._sharedReactionUpdated$.next({
        messageId: String(messageId),
        reaction,
      });
    });

    conn.on('RemoveReaction', (messageId: string | number) => {
      PrivateHubService._sharedReactionUpdated$.next({
        messageId: String(messageId),
        reaction: null,
      });
    });
  }

  public loadUserProfile(username: string): Observable<UserProfileDTO> {
    return this._http.get<UserProfileDTO>(
      `${this._apiUrl}/Contact/find/${encodeURIComponent(username)}`,
      { withCredentials: true }
    );
  }

  public findDirectConversation(username: string, targetUserId?: string): Observable<ConversationDTO | null> {
    return this._http
      .get<ConversationDTO[]>(`${this._apiUrl}/Conversation`, { withCredentials: true })
      .pipe(
        map(conversations => {
          const lowerName = username.toLowerCase();
          const lowerId = targetUserId?.toLowerCase();
          const found = conversations.find(
            c =>
              c.type === 'Direct' &&
              c.members?.some(
                m =>
                  m.userName?.toLowerCase() === lowerName ||
                  (lowerId && m.userId?.toLowerCase() === lowerId)
              )
          );
          return found ? { ...found, id: String(found.id) } : null;
        }),
        catchError(() => of(null))
      );
  }

  public reactToMessage(conversationId: string, messageId: string, reaction: string): Observable<void> {
    if (this._hubConnection?.state === HubConnectionState.Connected) {
      return from(this.invokeReactionHub('ReactToMessage', String(conversationId), String(messageId), reaction));
    }

    return this._http.post<void>(
      `${this._apiUrl}/MessageReacting/${encodeURIComponent(conversationId)}/${encodeURIComponent(messageId)}/reaction`,
      { reaction },
      { withCredentials: true }
    );
  }

  public removeReactionFromMessage(conversationId: string, messageId: string): Observable<void> {
    if (this._hubConnection?.state === HubConnectionState.Connected) {
      return from(this.invokeReactionHub('RemoveReactionFromMessage', String(conversationId), String(messageId)));
    }

    return this._http.delete<void>(
      `${this._apiUrl}/MessageReacting/${encodeURIComponent(conversationId)}/${encodeURIComponent(messageId)}/reaction`,
      { withCredentials: true }
    );
  }

  private async invokeReactionHub(methodName: string, ...args: unknown[]): Promise<void> {
    const res = await this.invokeHub<HubResult<unknown> | void>(methodName, ...args);
    if (res && typeof res === 'object' && res.isError) {
      throw new Error(res.firstError?.description || 'Reaction update failed');
    }
  }
}

import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '@environments/environment';
import { Friend, PendingFriendRequest } from '../dto/friend-list.dto';
import { ConversationDTO } from '../../group-hub/dto/conversation.dto';
import { normalizeConversation } from '../../group-hub/service/group-management.service';

@Injectable({
  providedIn: 'root',
})
export class FriendListService {
  private readonly apiUrl = `${environment.apiUrl}/Friend`;
  private readonly httpClient = inject(HttpClient);

  getFriendList(): Observable<Friend[]> {
    return this.httpClient
      .get<Friend[]>(`${this.apiUrl}/list`, { withCredentials: true })
      .pipe(
        map(friends =>
          friends.map(f => ({
            ...f,
            id: String(f.id),
            conversationId: f.conversationId != null ? String(f.conversationId) : null,
          }))
        )
      );
  }

  sendFriendRequest(username: string): Observable<ConversationDTO> {
    return this.httpClient
      .post<ConversationDTO>(
        `${this.apiUrl}/send-request`,
        { username },
        { withCredentials: true }
      )
      .pipe(map(normalizeConversation));
  }

  addFriend(username: string): Observable<ConversationDTO> {
    return this.sendFriendRequest(username);
  }

  acceptFriendRequest(conversationId: string): Observable<void> {
    return this.httpClient.post<void>(
      `${this.apiUrl}/accept/${conversationId}`,
      {},
      { withCredentials: true }
    );
  }

  declineFriendRequest(conversationId: string): Observable<void> {
    return this.httpClient.post<void>(
      `${this.apiUrl}/decline/${conversationId}`,
      {},
      { withCredentials: true }
    );
  }

  cancelFriendRequest(conversationId: string): Observable<void> {
    return this.httpClient.post<void>(
      `${this.apiUrl}/cancel/${conversationId}`,
      {},
      { withCredentials: true }
    );
  }

  removeFromFriendList(username: string): Observable<void> {
    return this.httpClient.delete<void>(
      `${this.apiUrl}/remove/${encodeURIComponent(username)}`,
      { withCredentials: true }
    );
  }

  getIncomingRequests(): Observable<PendingFriendRequest[]> {
    return this.httpClient
      .get<PendingFriendRequest[]>(`${this.apiUrl}/incoming-requests`, { withCredentials: true })
      .pipe(
        map(list =>
          list.map(r => ({
            ...r,
            conversationId: String(r.conversationId),
            userId: String(r.userId),
          }))
        )
      );
  }

  getOutgoingRequests(): Observable<PendingFriendRequest[]> {
    return this.httpClient
      .get<PendingFriendRequest[]>(`${this.apiUrl}/outgoing-requests`, { withCredentials: true })
      .pipe(
        map(list =>
          list.map(r => ({
            ...r,
            conversationId: String(r.conversationId),
            userId: String(r.userId),
          }))
        )
      );
  }
}

import { computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import {
  patchState,
  signalStore,
  withComputed,
  withHooks,
  withMethods,
  withProps,
  withState,
} from '@ngrx/signals';
import { setAllEntities } from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { tapResponse } from '@ngrx/operators';
import { distinctUntilChanged, EMPTY, filter, forkJoin, pipe, switchMap, tap } from 'rxjs';
import { ConversationDTO } from '../../group-hub/dto/conversation.dto';
import { MessageDTO } from '../../shared/messaging/dto/message.dto';
import { withMessaging } from '../../shared/messaging/store/messaging.feature';
import { LastChatStorageService } from '../../shared/services/last-chat-storage.service';
import { getInitials } from '../../shared/utils/avatar.util';
import { PrivateHubService } from '../service/private-hub.service';

interface PrivateHubState {
  username: string;
  targetUserId: string | null;
  targetDisplayName: string | null;
  targetProfilePictureUrl: string | null;
  isTargetOnline: boolean;
  canSendMessages: boolean;
  isLoadingChat: boolean;
}

const initialState: PrivateHubState = {
  username: '',
  targetUserId: null,
  targetDisplayName: null,
  targetProfilePictureUrl: null,
  isTargetOnline: false,
  canSendMessages: true,
  isLoadingChat: false,
};

function isDirectConversationActive(conv: ConversationDTO): boolean {
  return conv.members?.length === 2 && conv.members.every(m => m.status === 'Joined');
}

/**
 * Component-scoped SignalStore for Direct Message chats (`PrivateHubComponent`).
 * Composes `withMessaging` and owns direct-chat session loading, partner presence,
 * and real-time SignalR synchronization.
 */
export const PrivateHubStore = signalStore(
  withMessaging(PrivateHubService),
  withState(initialState),
  withProps(() => ({
    _chatService: inject(PrivateHubService),
  })),
  withComputed(
    ({ username, targetUserId, targetDisplayName, senderId, currentUserNickname }) => {
      const targetDisplayLabel = computed(() => targetDisplayName() || username());

      return {
        targetDisplayLabel,
        targetAvatarInitials: computed(() => getInitials(targetDisplayLabel(), '??')),
        reactionUserNames: computed<ReadonlyMap<string, string>>(() => {
          const map = new Map<string, string>();
          const myId = senderId();
          if (myId) {
            map.set(myId.toLowerCase(), currentUserNickname());
          }
          const partnerId = targetUserId();
          if (partnerId) {
            map.set(partnerId.toLowerCase(), targetDisplayLabel());
          }
          return map;
        }),
      };
    }
  ),
  withMethods(
    (
      store,
      router = inject(Router),
      lastChatStorage = inject(LastChatStorageService)
    ) => {
      const applyDirectConversation = (
        conv: ConversationDTO | null,
        history?: MessageDTO[]
      ): void => {
        if (!conv) {
          if (history !== undefined) {
            patchState(store, { isLoadingChat: false });
          }
          router.navigate(['/']);
          return;
        }

        const bothJoined = isDirectConversationActive(conv);
        const statePatch = {
          conversationId: conv.id,
          canSendMessages: bothJoined,
          isTargetOnline: bothJoined ? store.isTargetOnline() : false,
          ...(history !== undefined ? { isLoadingChat: false } : {}),
        };

        if (history !== undefined) {
          patchState(store, statePatch, setAllEntities(history));
        } else {
          patchState(store, statePatch);
        }

        store._chatService.joinConversation(conv.id);
      };

      const loadChat = rxMethod<string | undefined>(
        pipe(
          filter((u): u is string => !!u?.trim()),
          distinctUntilChanged(),
          tap(username => {
            store.clearMessages();
            lastChatStorage.set(username);
            patchState(store, {
              username,
              conversationId: null,
              isLoadingChat: true,
            });
          }),
          switchMap(username =>
            store._chatService.loadUserProfile(username).pipe(
              switchMap(profile => {
                const targetId = (profile.id ?? profile.userId)!;
                patchState(store, {
                  targetUserId: targetId,
                  targetDisplayName: profile.displayName,
                  targetProfilePictureUrl: profile.profilePictureUrl,
                  isTargetOnline: profile.isOnline ?? false,
                });

                return forkJoin({
                  conv: store._chatService.findDirectConversation(username, targetId),
                  history: store._chatService.loadChatHistory(targetId),
                });
              }),
              tapResponse({
                next: ({ conv, history }) => applyDirectConversation(conv, history),
                error: err => {
                  console.error('[PrivateHubStore] Failed to load chat:', err);
                  patchState(store, { isLoadingChat: false });
                  router.navigate(['/']);
                },
              })
            )
          )
        )
      );

      const _syncOnFriendsUpdated = rxMethod<void>(
        pipe(
          switchMap(() => {
            const username = store.username();
            const targetId = store.targetUserId();
            if (!username) return EMPTY;

            return store._chatService.findDirectConversation(username, targetId ?? undefined).pipe(
              tapResponse({
                next: conv => applyDirectConversation(conv),
                error: err =>
                  console.error('[PrivateHubStore] Failed to refresh direct conversation:', err),
              })
            );
          })
        )
      );

      return {
        loadChat,
        _syncOnFriendsUpdated,
      };
    }
  ),
  withHooks({
    onInit(store) {
      store._chatService.userStatusChanged$
        .pipe(takeUntilDestroyed())
        .subscribe(({ userId, isOnline }) => {
          const currentTargetId = store.targetUserId();
          if (currentTargetId && currentTargetId.toLowerCase() === userId.toLowerCase()) {
            patchState(store, { isTargetOnline: isOnline });
          }
        });

      store._syncOnFriendsUpdated(store._chatService.friendsUpdated$);

      store._chatService.messageReceived$
        .pipe(takeUntilDestroyed())
        .subscribe(msg => {
          const currentConvId = store.conversationId();
          const target = store.targetUserId();
          const isCurrentConversation = currentConvId
            ? msg.conversationId === currentConvId
            : !!target && msg.senderId.toLowerCase() === target.toLowerCase();

          store.receiveIncomingMessage(msg, isCurrentConversation);
        });
    },
    onDestroy(store) {
      store._chatService.disconnect();
    },
  })
);

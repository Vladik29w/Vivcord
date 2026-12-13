import { computed, inject, ProviderToken } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import {
  PartialStateUpdater,
  patchState,
  signalStoreFeature,
  withComputed,
  withHooks,
  withMethods,
  withProps,
  withState,
} from '@ngrx/signals';
import {
  addEntity,
  EntityState,
  removeAllEntities,
  setAllEntities,
  withEntities,
} from '@ngrx/signals/entities';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { tapResponse } from '@ngrx/operators';
import { concatMap, from, mergeMap, pipe } from 'rxjs';
import { AccountService } from '@account/service/account.service';
import { SidebarStore } from '../../../friend-list/store/sidebar.store';
import { ToastService } from '../../toast/service/toast.service';
import { MessageDTO } from '../dto/message.dto';
import {
  AttachmentSendTask,
  GifSendTask,
  MessagingFeatureState,
  SendMessageOptions,
  TextSendTask,
} from '../models/messaging.models';
import { MessageReactionsService } from '../reactions/service/message-reactions.service';
import { MessageReactionEvent, MessagingService } from '../service/messaging.service';

/**
 * Atomically replaces a temporary optimistic message ID with the real server-assigned ID
 * while preserving the message's exact position in `ids`.
 */
function replaceOptimisticMessageId(
  tempId: string,
  realId: string
): PartialStateUpdater<EntityState<MessageDTO>> {
  return state => {
    const existing = state.entityMap[tempId];
    if (!existing) {
      return {};
    }

    const nextEntityMap: Record<string, MessageDTO> = { ...state.entityMap };
    delete nextEntityMap[tempId];

    if (nextEntityMap[realId]) {
      return {
        ids: state.ids.filter(id => id !== tempId),
        entityMap: nextEntityMap,
      };
    }

    nextEntityMap[realId] = {
      ...existing,
      id: realId,
      status: 'sent',
    };

    return {
      ids: state.ids.map(id => (id === tempId ? realId : id)),
      entityMap: nextEntityMap,
    };
  };
}

function markMessageError(tempId: string): PartialStateUpdater<EntityState<MessageDTO>> {
  return state => {
    const existing = state.entityMap[tempId];
    if (!existing) {
      return {};
    }

    return {
      entityMap: {
        ...state.entityMap,
        [tempId]: { ...existing, status: 'error' },
      },
    };
  };
}

function applyMessageReactionUpdater(
  event: MessageReactionEvent,
  applyReactionFn: (messages: MessageDTO[], event: MessageReactionEvent) => MessageDTO[]
): PartialStateUpdater<EntityState<MessageDTO>> {
  return state => {
    const existing = state.entityMap[event.messageId];
    if (!existing) {
      return {};
    }

    const [updated] = applyReactionFn([existing], event);
    if (!updated) {
      return {};
    }

    return {
      entityMap: {
        ...state.entityMap,
        [event.messageId]: updated,
      },
    };
  };
}

//Composable SignalStore feature shared between `PrivateHubStore` and `GroupHubStore`.

export function withMessaging(hubServiceToken: ProviderToken<MessagingService>) {
  return signalStoreFeature(
    withEntities<MessageDTO>(),
    withState<MessagingFeatureState>({
      conversationId: null,
      activeUploads: 0,
    }),
    withProps(() => ({
      _messaging: inject(hubServiceToken),
      _reactions: inject(MessageReactionsService),
      _account: inject(AccountService),
      _toast: inject(ToastService),
      _router: inject(Router),
      _sidebarStore: inject(SidebarStore),
      _objectUrls: new Set<string>(),
    })),
    withComputed(({ entities, activeUploads, _account }) => {
      const senderId = computed(() => _account.currentUser()?.id);
      const currentUserNickname = computed(
        () => _account.currentUser()?.displayName || 'yourname'
      );

      return {
        messages: entities,
        messageCount: computed(() => entities().length),
        isUploading: computed(() => activeUploads() > 0),
        senderId,
        currentUserNickname,
        myProfilePictureUrl: computed(() => _account.currentUser()?.profilePictureUrl ?? null),
        myAvatarInitials: computed(() => {
          const name = currentUserNickname();
          return (name ? name.substring(0, 2) : 'ME').toUpperCase();
        }),
      };
    }),
    withMethods(store => {
      const isMyMessage = (msgSenderId: string): boolean => {
        const current = store.senderId();
        return !!current && msgSenderId.toLowerCase() === current.toLowerCase();
      };

      const clearObjectUrls = (): void => {
        store._objectUrls.forEach(url => URL.revokeObjectURL(url));
        store._objectUrls.clear();
      };

      const applyReactionEvent = (event: MessageReactionEvent): void => {
        patchState(
          store,
          applyMessageReactionUpdater(event, (msgs, ev) =>
            store._reactions.applyReactionEvent(msgs, ev)
          )
        );
      };

      /**
       * `concatMap` guarantees text messages arrive on the server in exact FIFO order.
       */
      const _enqueueTextSend = rxMethod<TextSendTask>(
        pipe(
          concatMap(({ tempId, conversationId, text }) =>
            from(store._messaging.sendMessage(conversationId, text)).pipe(
              tapResponse({
                next: realId => patchState(store, replaceOptimisticMessageId(tempId, realId)),
                error: () => patchState(store, markMessageError(tempId)),
              })
            )
          )
        )
      );

      /**
       * `concatMap` preserves strict FIFO order for GIF sends.
       */
      const _enqueueGifSend = rxMethod<GifSendTask>(
        pipe(
          concatMap(({ tempId, conversationId, gifUrl }) =>
            from(store._messaging.sendMessage(conversationId, '', gifUrl, 'image')).pipe(
              tapResponse({
                next: realId => patchState(store, replaceOptimisticMessageId(tempId, realId)),
                error: () => patchState(store, markMessageError(tempId)),
              })
            )
          )
        )
      );

      /**
       * `mergeMap` runs media uploads in parallel so large videos never block text chat.
       */
      const _enqueueAttachmentSend = rxMethod<AttachmentSendTask>(
        pipe(
          mergeMap(({ tempId, conversationId, text, file }) => {
            patchState(store, state => ({ activeUploads: state.activeUploads + 1 }));

            return from(
              store._messaging.sendMessageWithAttachment(conversationId, text, file)
            ).pipe(
              tapResponse({
                next: realId => patchState(store, replaceOptimisticMessageId(tempId, realId)),
                error: () => patchState(store, markMessageError(tempId)),
                finalize: () =>
                  patchState(store, state => ({
                    activeUploads: Math.max(0, state.activeUploads - 1),
                  })),
              })
            );
          })
        )
      );

      return {
        isMyMessage,
        clearObjectUrls,
        applyReactionEvent,

        setConversationId(conversationId: string | null): void {
          patchState(store, { conversationId });
        },

        setMessages(messages: MessageDTO[]): void {
          patchState(store, setAllEntities(messages));
        },

        clearMessages(): void {
          clearObjectUrls();
          patchState(store, removeAllEntities());
        },

        send({ text, file, groupId }: SendMessageOptions): boolean {
          const convId = store.conversationId();
          const myId = store.senderId();
          if (!convId || !myId || (!text.trim() && !file)) {
            return false;
          }

          const tempId = crypto.randomUUID();
          const now = new Date();

          if (file) {
            const localPreviewUrl = URL.createObjectURL(file);
            store._objectUrls.add(localPreviewUrl);
            const attachmentType: 'image' | 'video' = file.type.startsWith('video/')
              ? 'video'
              : 'image';

            const optimisticMsg: MessageDTO = {
              id: tempId,
              conversationId: convId,
              ...(groupId ? { groupId } : {}),
              senderId: myId,
              text,
              status: 'sending',
              attachmentUrl: localPreviewUrl,
              attachmentType,
              timestamp: now,
              createdAt: now,
            };

            patchState(store, addEntity(optimisticMsg));
            _enqueueAttachmentSend({ tempId, conversationId: convId, text, file });
            return true;
          }

          const optimisticMsg: MessageDTO = {
            id: tempId,
            conversationId: convId,
            ...(groupId ? { groupId } : {}),
            senderId: myId,
            text,
            status: 'sending',
            timestamp: now,
            createdAt: now,
          };

          patchState(store, addEntity(optimisticMsg));
          _enqueueTextSend({ tempId, conversationId: convId, text });
          return true;
        },

        sendGif(gifUrl: string, groupId?: string): boolean {
          const convId = store.conversationId();
          const myId = store.senderId();
          if (!convId || !myId || !gifUrl) {
            return false;
          }

          const tempId = crypto.randomUUID();
          const now = new Date();

          const optimisticMsg: MessageDTO = {
            id: tempId,
            conversationId: convId,
            ...(groupId ? { groupId } : {}),
            senderId: myId,
            text: '',
            status: 'sending',
            attachmentUrl: gifUrl,
            attachmentType: 'image',
            timestamp: now,
            createdAt: now,
          };

          patchState(store, addEntity(optimisticMsg));
          _enqueueGifSend({ tempId, conversationId: convId, gifUrl });
          return true;
        },

        receiveIncomingMessage(msg: MessageDTO, isCurrentConversation: boolean): void {
          if (isMyMessage(msg.senderId)) {
            return;
          }

          if (isCurrentConversation) {
            const fullMsg: MessageDTO = {
              ...msg,
              id: msg.id ?? crypto.randomUUID(),
              status: 'sent',
            };
            patchState(store, addEntity(fullMsg));
            return;
          }

          const senderName = msg.senderName || 'Someone';
          const msgConvId = msg.conversationId ?? msg.groupId;
          const isGroupConversation = !!msgConvId && store._sidebarStore.groupIdsSet().has(msgConvId);

          store._toast.show({
            title: senderName,
            message:
              msg.text ||
              (msg.attachmentType ? `Sent a ${msg.attachmentType}` : 'Sent an attachment'),
            avatarUrl: msg.senderAvatarUrl,
            avatarInitials: senderName.substring(0, 2).toUpperCase(),
            type: 'message',
            onClick: () => {
              if (isGroupConversation && msgConvId) {
                store._router.navigate(['/group', msgConvId]);
              } else if (msg.senderName) {
                store._router.navigate(['/chat', msg.senderName]);
              } else if (msgConvId) {
                store._router.navigate(['/group', msgConvId]);
              }
            },
          });
        },
      };
    }),
    withHooks({
      onInit(store) {
        store._messaging.connectToHub();
        store._reactions.reactionUpdated$
          .pipe(takeUntilDestroyed())
          .subscribe(event => store.applyReactionEvent(event));
      },
      onDestroy(store) {
        store.clearObjectUrls();
      },
    })
  );
}

import { inject } from '@angular/core';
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
import { withMessaging } from '../../shared/messaging/store/messaging.feature';
import { GroupHubService } from '../service/group-hub.service';
import { GroupManagementService } from '../service/group-management.service';
import { withGroupManagement } from './feature-stores/group-management.feature';
import { withGroupMembers } from './feature-stores/group-members.feature';

interface GroupHubSessionState {
  isLoadingGroup: boolean;
}

const initialState: GroupHubSessionState = {
  isLoadingGroup: false,
};

/**
 * Component-scoped SignalStore for Group chats (`GroupHubComponent`).
 * Composes `withMessaging`, `withGroupMembers`, and `withGroupManagement`,
 * while owning group session loading and SignalR synchronization.
 */
export const GroupHubStore = signalStore(
  withMessaging(GroupHubService),
  withGroupMembers(),
  withGroupManagement(),
  withState(initialState),
  withProps(() => ({
    _groupService: inject(GroupHubService),
    _groupManagement: inject(GroupManagementService),
  })),
  withComputed(({ conversationId }) => ({
    groupId: conversationId,
  })),
  withMethods((store, router = inject(Router)) => ({
    /**
     * `switchMap` cancels stale group/history requests when rapidly switching groups.
     */
    loadGroup: rxMethod<string | null | undefined>(
      pipe(
        filter((id): id is string => !!id?.trim()),
        distinctUntilChanged(),
        tap(id => {
          store.clearMessages();
          store.clearMemberFeedback();
          patchState(store, {
            conversationId: id,
            isLoadingGroup: true,
          });
          store._groupService.joinGroup(id);
        }),
        switchMap(id =>
          forkJoin({
            group: store._groupManagement.getGroup(id),
            history: store._groupService.loadGroupHistory(id),
          }).pipe(
            tapResponse({
              next: ({ group, history }) => {
                patchState(
                  store,
                  { groupInfo: group, isLoadingGroup: false },
                  setAllEntities(history)
                );
              },
              error: err => {
                console.error('[GroupHubStore] Failed to load group info:', err);
                patchState(store, { isLoadingGroup: false });
                router.navigate(['/']);
              },
            })
          )
        )
      )
    ),
  })),
  withHooks({
    onInit(store) {
      const router = inject(Router);

      store._groupService.groupsUpdated$
        .pipe(
          switchMap(updatedConvId => {
            const currentId = store.conversationId();
            if (!currentId || (updatedConvId && updatedConvId !== currentId)) {
              return EMPTY;
            }

            return store._groupManagement.getGroup(currentId).pipe(
              tapResponse({
                next: group => patchState(store, { groupInfo: group }),
                error: () => router.navigate(['/']),
              })
            );
          }),
          takeUntilDestroyed()
        )
        .subscribe();

      store._groupService.messageReceived$
        .pipe(takeUntilDestroyed())
        .subscribe(msg => {
          const currentGroupId = store.conversationId();
          const isCurrentConversation = !!currentGroupId && msg.conversationId === currentGroupId;
          store.receiveIncomingMessage(msg, isCurrentConversation);
        });
    },
    onDestroy(store) {
      store._groupService.disconnect();
    },
  })
);

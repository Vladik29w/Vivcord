import { inject, Signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  patchState,
  signalStoreFeature,
  type,
  withMethods,
  withState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { tapResponse } from '@ngrx/operators';
import { EMPTY, exhaustMap, pipe, switchMap, tap, timer } from 'rxjs';
import { SidebarStore } from '../../../friend-list/store/sidebar.store';
import { ToastService } from '../../../shared/toast/service/toast.service';
import { extractHttpError } from '../../../shared/utils/http-error.util';
import { GroupChatDTO } from '../../dto/conversation.dto';
import { GroupManagementService } from '../../service/group-management.service';

export interface GroupManagementState {
  isAddingMember: boolean;
  removingMemberUsername: string | null;
  assigningAdminUsername: string | null;
  isLeavingOrDeleting: boolean;
  addMemberError: string | null;
  addMemberSuccess: string | null;
}

const initialManagementState: GroupManagementState = {
  isAddingMember: false,
  removingMemberUsername: null,
  assigningAdminUsername: null,
  isLeavingOrDeleting: false,
  addMemberError: null,
  addMemberSuccess: null,
};

/**
 * SignalStore feature responsible for group administration & membership actions
 * (invite, kick, transfer admin, leave, delete) and their form feedback state.
 */
export function withGroupManagement() {
  return signalStoreFeature(
    type<{
      state: {
        conversationId: string | null;
        groupInfo: GroupChatDTO | null;
      };
      props: {
        groupTitle: Signal<string>;
      };
    }>(),
    withState(initialManagementState),
    withMethods(
      (
        store,
        groupManagement = inject(GroupManagementService),
        sidebar = inject(SidebarStore),
        toastService = inject(ToastService),
        router = inject(Router)
      ) => {
        /**
         * `switchMap` coalesces overlapping group info reloads.
         */
        const reloadGroup = rxMethod<string | void>(
          pipe(
            switchMap(explicitId => {
              const id = explicitId || store.conversationId();
              if (!id) return EMPTY;

              return groupManagement.getGroup(id).pipe(
                tapResponse({
                  next: group => patchState(store, { groupInfo: group }),
                  error: err => console.error('[GroupHubStore] Failed to reload group info:', err),
                })
              );
            })
          )
        );

        /**
         * Replaces unmanaged `setTimeout` — resets automatically on new invitations or store destroy.
         */
        const scheduleClearSuccess = rxMethod<void>(
          pipe(
            switchMap(() => timer(3000)),
            tap(() => patchState(store, { addMemberSuccess: null }))
          )
        );

        return {
          reloadGroup,

          clearMemberFeedback(): void {
            patchState(store, { addMemberError: null, addMemberSuccess: null });
          },

          /**
           * `exhaustMap` prevents duplicate invitations on double-submit.
           */
          inviteMember: rxMethod<string>(
            pipe(
              exhaustMap(userName => {
                const gId = store.conversationId();
                const trimmed = userName.trim();
                if (!gId || !trimmed) return EMPTY;

                patchState(store, {
                  isAddingMember: true,
                  addMemberError: null,
                  addMemberSuccess: null,
                });

                return groupManagement.inviteMember(gId, trimmed).pipe(
                  tapResponse({
                    next: () => {
                      patchState(store, { addMemberSuccess: `Invitation sent to @${trimmed}` });
                      reloadGroup(gId);
                      scheduleClearSuccess();
                    },
                    error: err => {
                      patchState(store, {
                        addMemberError: extractHttpError(err, 'Failed to invite member'),
                      });
                    },
                    finalize: () => patchState(store, { isAddingMember: false }),
                  })
                );
              })
            )
          ),

          /**
           * `exhaustMap` prevents double-kick race conditions.
           */
          removeMember: rxMethod<string>(
            pipe(
              exhaustMap(userName => {
                const gId = store.conversationId();
                const trimmed = userName.trim();
                if (!gId || !trimmed) return EMPTY;

                patchState(store, { removingMemberUsername: trimmed });

                return groupManagement.kickMember(gId, trimmed).pipe(
                  tapResponse({
                    next: () => reloadGroup(gId),
                    error: err => console.error('[GroupHubStore] Kick member failed:', err),
                    finalize: () => patchState(store, { removingMemberUsername: null }),
                  })
                );
              })
            )
          ),

          /**
           * `exhaustMap` prevents duplicate admin transfers.
           */
          assignAdmin: rxMethod<string>(
            pipe(
              exhaustMap(userName => {
                const gId = store.conversationId();
                const trimmed = userName.trim();
                if (!gId || !trimmed) return EMPTY;

                patchState(store, { assigningAdminUsername: trimmed });

                return groupManagement.assignAdmin(gId, trimmed).pipe(
                  tapResponse({
                    next: () => {
                      reloadGroup(gId);
                      toastService.show({
                        title: 'Admin transferred',
                        message: `@${trimmed} is now the group admin`,
                        type: 'success',
                      });
                    },
                    error: err => {
                      console.error('[GroupHubStore] Assign admin failed:', err);
                      toastService.show({
                        title: 'Failed to assign admin',
                        message: extractHttpError(err, 'Could not transfer admin role'),
                        type: 'error',
                      });
                    },
                    finalize: () => patchState(store, { assigningAdminUsername: null }),
                  })
                );
              })
            )
          ),

          /**
           * `exhaustMap` protects destructive leave operation from double clicks.
           */
          leaveGroup: rxMethod<void>(
            pipe(
              exhaustMap(() => {
                const gId = store.conversationId();
                if (!gId) return EMPTY;

                const title = store.groupTitle();
                patchState(store, { isLeavingOrDeleting: true });

                return groupManagement.leaveGroup(gId).pipe(
                  tapResponse({
                    next: () => {
                      sidebar.refreshGroups({ notifyNew: false });
                      toastService.show({
                        title: 'Left group',
                        message: `You left "${title}"`,
                        type: 'info',
                      });
                      router.navigate(['/']);
                    },
                    error: err => {
                      console.error('[GroupHubStore] Leave group failed:', err);
                      toastService.show({
                        title: 'Failed to leave group',
                        message: extractHttpError(err, 'An error occurred'),
                        type: 'error',
                      });
                    },
                    finalize: () => patchState(store, { isLeavingOrDeleting: false }),
                  })
                );
              })
            )
          ),

          /**
           * `exhaustMap` protects destructive delete operation from double clicks.
           */
          deleteGroup: rxMethod<void>(
            pipe(
              exhaustMap(() => {
                const gId = store.conversationId();
                if (!gId) return EMPTY;

                const title = store.groupTitle();
                patchState(store, { isLeavingOrDeleting: true });

                return groupManagement.deleteGroup(gId).pipe(
                  tapResponse({
                    next: () => {
                      sidebar.refreshGroups({ notifyNew: false });
                      toastService.show({
                        title: 'Group deleted',
                        message: `Group "${title}" was deleted`,
                        type: 'info',
                      });
                      router.navigate(['/']);
                    },
                    error: err => {
                      console.error('[GroupHubStore] Delete group failed:', err);
                      toastService.show({
                        title: 'Failed to delete group',
                        message: extractHttpError(err, 'Only group admin can delete the group'),
                        type: 'error',
                      });
                    },
                    finalize: () => patchState(store, { isLeavingOrDeleting: false }),
                  })
                );
              })
            )
          ),
        };
      }
    )
  );
}

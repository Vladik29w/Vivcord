import { computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import {
  patchState,
  signalStore,
  withComputed,
  withHooks,
  withMethods,
  withProps,
  withState,
} from '@ngrx/signals';
import { rxMethod } from '@ngrx/signals/rxjs-interop';
import { tapResponse } from '@ngrx/operators';
import {
  catchError,
  concatMap,
  EMPTY,
  exhaustMap,
  forkJoin,
  map,
  of,
  pipe,
  switchMap,
} from 'rxjs';
import { AccountService } from '@account/service/account.service';
import { Friend, PendingFriendRequest } from '../dto/friend-list.dto';
import { FriendListService } from '../service/friend-list.service';
import { GroupChatDTO } from '../../group-hub/dto/conversation.dto';
import { GroupManagementService } from '../../group-hub/service/group-management.service';
import { PrivateHubService } from '../../private-hub/service/private-hub.service';
import { ToastService } from '../../shared/toast/service/toast.service';

export type SidebarTab = 'chats' | 'groups';

interface SidebarState {
  friends: Friend[];
  incomingRequests: PendingFriendRequest[];
  outgoingRequests: PendingFriendRequest[];
  groups: GroupChatDTO[];
  pendingGroupInvites: GroupChatDTO[];
  activeTab: SidebarTab;
  showAddFriend: boolean;
  showCreateGroup: boolean;
  isLoading: boolean;
  isAddingFriend: boolean;
  isCreatingGroup: boolean;
}

const initialState: SidebarState = {
  friends: [],
  incomingRequests: [],
  outgoingRequests: [],
  groups: [],
  pendingGroupInvites: [],
  activeTab: 'chats',
  showAddFriend: false,
  showCreateGroup: false,
  isLoading: false,
  isAddingFriend: false,
  isCreatingGroup: false,
};

function getInitials(name: string): string {
  return (name ? name.substring(0, 2) : '??').toUpperCase();
}

function extractHttpError(err: unknown, fallback: string): string {
  if (err instanceof HttpErrorResponse) {
    if (typeof err.error === 'string' && err.error.trim()) {
      return err.error;
    }
    if (err.error && typeof err.error === 'object') {
      const body = err.error as Record<string, unknown>;
      const detail = body['detail'];
      const title = body['title'];
      if (typeof detail === 'string' && detail.trim()) return detail;
      if (typeof title === 'string' && title.trim()) return title;
    }
  }
  return fallback;
}

/**
 * Global root store for the navigation sidebar: friends, friend requests,
 * groups, pending group invites, and their real-time SignalR synchronization.
 */
export const SidebarStore = signalStore(
  { providedIn: 'root' },
  withState(initialState),
  withProps(() => ({
    _friendService: inject(FriendListService),
    _groupManagement: inject(GroupManagementService),
    _privateHub: inject(PrivateHubService),
    _accountService: inject(AccountService),
    _toastService: inject(ToastService),
    _router: inject(Router),
  })),
  withComputed(({ groups, incomingRequests, pendingGroupInvites, _accountService }) => {
    const userDisplayName = computed(
      () => _accountService.currentUser()?.displayName || 'yourname'
    );

    return {
      userDisplayName,
      userAvatarInitials: computed(() => {
        const name = userDisplayName();
        return (name ? name.substring(0, 2) : 'ME').toUpperCase();
      }),
      userProfilePictureUrl: computed(() => _accountService.currentUser()?.profilePictureUrl ?? null),
      incomingRequestsCount: computed(() => incomingRequests().length),
      pendingGroupInvitesCount: computed(() => pendingGroupInvites().length),
      groupIdsSet: computed<ReadonlySet<string>>(() => new Set(groups().map(g => g.id))),
    };
  }),
  withMethods(store => {
    /**
     * `switchMap` coalesces bursts of SignalR `friendsUpdated$` or manual refreshes
     * so stale responses can never overwrite fresher data.
     */
    const refreshFriends = rxMethod<{ notifyNew?: boolean } | void>(
      pipe(
        switchMap(options => {
          const notifyNew = !!options && options.notifyNew === true;
          const previousIncomingIds = new Set(store.incomingRequests().map(r => r.conversationId));
          const previousFriendIds = new Set(store.friends().map(f => f.id));

          return forkJoin({
            friends: store._friendService.getFriendList().pipe(
              catchError(err => {
                console.error('[SidebarStore] Failed to refresh friend list:', err);
                return of(store.friends());
              })
            ),
            incoming: store._friendService.getIncomingRequests().pipe(
              catchError(err => {
                console.error('[SidebarStore] Failed to refresh incoming requests:', err);
                return of(store.incomingRequests());
              })
            ),
            outgoing: store._friendService.getOutgoingRequests().pipe(
              catchError(err => {
                console.error('[SidebarStore] Failed to refresh outgoing requests:', err);
                return of(store.outgoingRequests());
              })
            ),
          }).pipe(
            tapResponse({
              next: ({ friends, incoming, outgoing }) => {
                patchState(store, {
                  friends,
                  incomingRequests: incoming,
                  outgoingRequests: outgoing,
                });

                if (notifyNew) {
                  for (const friend of friends) {
                    if (!previousFriendIds.has(friend.id) && friend.conversationId) {
                      store._privateHub.joinConversation(friend.conversationId);
                    }
                  }

                  for (const req of incoming) {
                    if (!previousIncomingIds.has(req.conversationId)) {
                      store._toastService.show({
                        title: 'New friend request',
                        message: `${req.displayName || req.userName} (@${req.userName}) sent you a friend request`,
                        avatarUrl: req.profilePictureUrl,
                        avatarInitials: getInitials(req.displayName || req.userName),
                        type: 'info',
                        onClick: () => patchState(store, { activeTab: 'chats' }),
                      });
                    }
                  }
                }
              },
              error: err => console.error('[SidebarStore] refreshFriends failed:', err),
            })
          );
        })
      )
    );

    /**
     * `switchMap` coalesces rapid SignalR `groupsUpdated$` events.
     */
    const refreshGroups = rxMethod<{ notifyNew?: boolean } | void>(
      pipe(
        switchMap(options => {
          const notifyNew = !!options && options.notifyNew === true;
          const previousInviteIds = new Set(store.pendingGroupInvites().map(g => g.id));

          return forkJoin({
            groups: store._groupManagement.getMyGroups().pipe(
              catchError(err => {
                console.error('[SidebarStore] Failed to refresh groups:', err);
                return of(store.groups());
              })
            ),
            invites: store._groupManagement.getPendingInvites().pipe(
              catchError(err => {
                console.error('[SidebarStore] Failed to refresh pending group invites:', err);
                return of(store.pendingGroupInvites());
              })
            ),
          }).pipe(
            tapResponse({
              next: ({ groups, invites }) => {
                patchState(store, {
                  groups,
                  pendingGroupInvites: invites,
                });

                if (notifyNew) {
                  for (const invite of invites) {
                    if (!previousInviteIds.has(invite.id)) {
                      store._toastService.show({
                        title: 'Group invitation',
                        message: `You were invited to "${invite.title || invite.name}"`,
                        type: 'info',
                        onClick: () => patchState(store, { activeTab: 'groups' }),
                      });
                    }
                  }
                }
              },
              error: err => console.error('[SidebarStore] refreshGroups failed:', err),
            })
          );
        })
      )
    );

    return {
      refreshFriends,
      refreshGroups,

      loadAll(): void {
        refreshFriends({ notifyNew: false });
        refreshGroups({ notifyNew: false });
      },

      setActiveTab(activeTab: SidebarTab): void {
        patchState(store, { activeTab });
      },

      toggleAddFriend(): void {
        patchState(store, state => {
          const next = !state.showAddFriend;
          return {
            showAddFriend: next,
            showCreateGroup: next ? false : state.showCreateGroup,
          };
        });
      },

      toggleCreateGroup(): void {
        patchState(store, state => {
          const next = !state.showCreateGroup;
          return {
            showCreateGroup: next,
            showAddFriend: next ? false : state.showAddFriend,
          };
        });
      },

      /**
       * `exhaustMap` prevents double-submitting the same friend request.
       */
      addFriend: rxMethod<string>(
        pipe(
          map(userName => userName.trim()),
          exhaustMap(trimmed => {
            if (!trimmed) return EMPTY;
            patchState(store, { isAddingFriend: true });

            return store._friendService.sendFriendRequest(trimmed).pipe(
              tapResponse({
                next: conv => {
                  patchState(store, { showAddFriend: false });
                  const allJoined =
                    conv.members &&
                    conv.members.length > 0 &&
                    conv.members.every(m => m.status === 'Joined');

                  if (allJoined) {
                    store._privateHub.joinConversation(conv.id);
                    store._toastService.show({
                      title: 'Friend added',
                      message: `@${trimmed} has been added to your friend list`,
                      type: 'success',
                    });
                  } else {
                    store._toastService.show({
                      title: 'Friend request sent',
                      message: `Friend request sent to @${trimmed}`,
                      type: 'info',
                    });
                  }
                  refreshFriends({ notifyNew: false });
                },
                error: err => {
                  console.error('[SidebarStore] Failed to send friend request:', err);
                  store._toastService.show({
                    title: 'Failed to add friend',
                    message: extractHttpError(err, 'User not found or request already pending'),
                    type: 'error',
                  });
                },
                finalize: () => patchState(store, { isAddingFriend: false }),
              })
            );
          })
        )
      ),

      /**
       * `concatMap` queues rapid clicks across multiple incoming requests without dropping any.
       */
      acceptFriendRequest: rxMethod<PendingFriendRequest>(
        pipe(
          concatMap(req =>
            store._friendService.acceptFriendRequest(req.conversationId).pipe(
              tapResponse({
                next: () => {
                  store._privateHub.joinConversation(req.conversationId);
                  store._toastService.show({
                    title: 'Friend added',
                    message: `You and ${req.displayName || req.userName} are now friends`,
                    type: 'success',
                  });
                  refreshFriends({ notifyNew: false });
                },
                error: err => {
                  console.error('[SidebarStore] Failed to accept friend request:', err);
                  store._toastService.show({
                    title: 'Error',
                    message: 'Failed to accept friend request',
                    type: 'error',
                  });
                },
              })
            )
          )
        )
      ),

      declineFriendRequest: rxMethod<PendingFriendRequest>(
        pipe(
          concatMap(req =>
            store._friendService.declineFriendRequest(req.conversationId).pipe(
              tapResponse({
                next: () => {
                  store._toastService.show({
                    title: 'Request declined',
                    message: `Declined friend request from ${req.displayName || req.userName}`,
                    type: 'info',
                  });
                  refreshFriends({ notifyNew: false });
                },
                error: err =>
                  console.error('[SidebarStore] Failed to decline friend request:', err),
              })
            )
          )
        )
      ),

      cancelFriendRequest: rxMethod<PendingFriendRequest>(
        pipe(
          concatMap(req =>
            store._friendService.cancelFriendRequest(req.conversationId).pipe(
              tapResponse({
                next: () => {
                  store._toastService.show({
                    title: 'Request cancelled',
                    message: `Cancelled friend request to ${req.displayName || req.userName}`,
                    type: 'info',
                  });
                  refreshFriends({ notifyNew: false });
                },
                error: err =>
                  console.error('[SidebarStore] Failed to cancel friend request:', err),
              })
            )
          )
        )
      ),

      removeFriend: rxMethod<{ userName: string; isActiveChat: boolean }>(
        pipe(
          concatMap(({ userName, isActiveChat }) =>
            store._friendService.removeFromFriendList(userName).pipe(
              tapResponse({
                next: () => {
                  if (isActiveChat) {
                    store._router.navigate(['/']);
                  }
                  store._toastService.show({
                    title: 'Friend removed',
                    message: `Removed ${userName} from friend list`,
                    type: 'info',
                  });
                  refreshFriends({ notifyNew: false });
                },
                error: err => {
                  console.error('[SidebarStore] Failed to remove friend:', err);
                  store._toastService.show({
                    title: 'Failed to remove friend',
                    message: 'An error occurred while removing friend',
                    type: 'error',
                  });
                },
              })
            )
          )
        )
      ),

      /**
       * `exhaustMap` prevents accidentally creating duplicate groups on double-click.
       */
      createGroup: rxMethod<string>(
        pipe(
          map(name => name.trim()),
          exhaustMap(trimmed => {
            if (!trimmed) return EMPTY;
            patchState(store, { isCreatingGroup: true });

            return store._groupManagement.createGroup(trimmed).pipe(
              tapResponse({
                next: group => {
                  store._privateHub.joinConversation(group.id);
                  patchState(store, { showCreateGroup: false });
                  store._router.navigate(['/group', group.id]);
                  store._toastService.show({
                    title: 'Group created',
                    message: `Group "${group.title || group.name}" was created successfully`,
                    type: 'success',
                  });
                  refreshGroups({ notifyNew: false });
                },
                error: err => {
                  console.error('[SidebarStore] Failed to create group:', err);
                  store._toastService.show({
                    title: 'Failed to create group',
                    message: 'An error occurred while creating group',
                    type: 'error',
                  });
                },
                finalize: () => patchState(store, { isCreatingGroup: false }),
              })
            );
          })
        )
      ),

      acceptGroupInvite: rxMethod<GroupChatDTO>(
        pipe(
          concatMap(group =>
            store._groupManagement.acceptInvite(group.id).pipe(
              tapResponse({
                next: () => {
                  store._privateHub.joinConversation(group.id);
                  store._router.navigate(['/group', group.id]);
                  store._toastService.show({
                    title: 'Joined group',
                    message: `You joined "${group.title || group.name}"`,
                    type: 'success',
                  });
                  refreshGroups({ notifyNew: false });
                },
                error: err => {
                  console.error('[SidebarStore] Failed to accept group invite:', err);
                  store._toastService.show({
                    title: 'Error',
                    message: 'Failed to accept group invite',
                    type: 'error',
                  });
                },
              })
            )
          )
        )
      ),

      declineGroupInvite: rxMethod<GroupChatDTO>(
        pipe(
          concatMap(group =>
            store._groupManagement.declineInvite(group.id).pipe(
              tapResponse({
                next: () => {
                  store._toastService.show({
                    title: 'Invite declined',
                    message: `Declined invite to "${group.title || group.name}"`,
                    type: 'info',
                  });
                  refreshGroups({ notifyNew: false });
                },
                error: err =>
                  console.error('[SidebarStore] Failed to decline group invite:', err),
              })
            )
          )
        )
      ),
    };
  }),
  withHooks({
    onInit(store) {
      store._privateHub.connectToHub();
      store.loadAll();

      store._privateHub.friendsUpdated$
        .pipe(takeUntilDestroyed())
        .subscribe(() => store.refreshFriends({ notifyNew: true }));

      store._privateHub.groupsUpdated$
        .pipe(takeUntilDestroyed())
        .subscribe(() => store.refreshGroups({ notifyNew: true }));

      store._privateHub.userStatusChanged$
        .pipe(takeUntilDestroyed())
        .subscribe(({ userId, isOnline }) => {
          const lowerId = userId.toLowerCase();
          patchState(store, state => ({
            friends: state.friends.map(f =>
              f.id.toLowerCase() === lowerId ? { ...f, isOnline } : f
            ),
          }));
        });
    },
  })
);

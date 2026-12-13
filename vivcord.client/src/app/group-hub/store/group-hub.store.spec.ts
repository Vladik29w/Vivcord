import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { vi } from 'vitest';
import { AccountService } from '@account/service/account.service';
import { SidebarStore } from '../../friend-list/store/sidebar.store';
import { MessageDTO } from '../../shared/messaging/dto/message.dto';
import { MessageReactionsService } from '../../shared/messaging/reactions/service/message-reactions.service';
import { MessageReactionEvent } from '../../shared/messaging/service/messaging.service';
import { ToastService } from '../../shared/toast/service/toast.service';
import { GroupChatDTO } from '../dto/conversation.dto';
import { GroupHubService } from '../service/group-hub.service';
import { GroupManagementService } from '../service/group-management.service';
import { GroupHubStore } from './group-hub.store';

describe('GroupHubStore', () => {
  let store: InstanceType<typeof GroupHubStore>;
  let groupsUpdated$: Subject<string | undefined>;
  let messageReceived$: Subject<MessageDTO>;
  let reactionUpdated$: Subject<MessageReactionEvent>;

  let groupServiceMock: {
    connectToHub: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    joinGroup: ReturnType<typeof vi.fn>;
    loadGroupHistory: ReturnType<typeof vi.fn>;
    sendMessage: ReturnType<typeof vi.fn>;
    sendMessageWithAttachment: ReturnType<typeof vi.fn>;
    groupsUpdated$: Subject<string | undefined>;
    messageReceived$: Subject<MessageDTO>;
  };

  let groupManagementMock: {
    getGroup: ReturnType<typeof vi.fn>;
    inviteMember: ReturnType<typeof vi.fn>;
    kickMember: ReturnType<typeof vi.fn>;
    assignAdmin: ReturnType<typeof vi.fn>;
    leaveGroup: ReturnType<typeof vi.fn>;
    deleteGroup: ReturnType<typeof vi.fn>;
  };

  let sidebarMock: {
    groupIdsSet: ReturnType<typeof signal<Set<string>>>;
    refreshGroups: ReturnType<typeof vi.fn>;
  };

  let toastMock: { show: ReturnType<typeof vi.fn> };
  let routerMock: { navigate: ReturnType<typeof vi.fn> };

  const sampleGroup: GroupChatDTO = {
    id: 'group-1',
    title: 'Dev Team',
    type: 'Group',
    createdAt: '2026-10-20T12:00:00Z',
    members: [
      {
        userId: 'user-me',
        userName: 'me',
        displayName: 'My Nick',
        role: 'Admin',
        status: 'Joined',
      },
      {
        userId: 'user-alice',
        userName: 'alice',
        displayName: 'Alice Smith',
        profilePictureUrl: 'https://cdn/alice.png',
        role: 'Member',
        status: 'Joined',
      },
      {
        userId: 'user-left',
        userName: 'ghost',
        displayName: 'Ghost',
        role: 'Member',
        status: 'Left',
      },
    ],
  };

  beforeEach(() => {
    groupsUpdated$ = new Subject<string | undefined>();
    messageReceived$ = new Subject<MessageDTO>();
    reactionUpdated$ = new Subject<MessageReactionEvent>();

    groupServiceMock = {
      connectToHub: vi.fn(),
      disconnect: vi.fn(),
      joinGroup: vi.fn().mockResolvedValue(undefined),
      loadGroupHistory: vi.fn().mockReturnValue(of([])),
      sendMessage: vi.fn().mockResolvedValue('real-msg-id'),
      sendMessageWithAttachment: vi.fn().mockResolvedValue('real-media-id'),
      groupsUpdated$,
      messageReceived$,
    };

    groupManagementMock = {
      getGroup: vi.fn().mockReturnValue(of(sampleGroup)),
      inviteMember: vi.fn().mockReturnValue(of(void 0)),
      kickMember: vi.fn().mockReturnValue(of(void 0)),
      assignAdmin: vi.fn().mockReturnValue(of(void 0)),
      leaveGroup: vi.fn().mockReturnValue(of(void 0)),
      deleteGroup: vi.fn().mockReturnValue(of(void 0)),
    };

    sidebarMock = {
      groupIdsSet: signal(new Set<string>(['group-1'])),
      refreshGroups: vi.fn(),
    };

    toastMock = { show: vi.fn() };
    routerMock = { navigate: vi.fn() };

    TestBed.configureTestingModule({
      providers: [
        GroupHubStore,
        { provide: GroupHubService, useValue: groupServiceMock },
        { provide: GroupManagementService, useValue: groupManagementMock },
        { provide: SidebarStore, useValue: sidebarMock },
        { provide: ToastService, useValue: toastMock },
        { provide: Router, useValue: routerMock },
        {
          provide: AccountService,
          useValue: {
            currentUser: signal({
              id: 'user-me',
              email: 'me@example.com',
              userName: 'me',
              displayName: 'My Nick',
              profilePictureUrl: 'https://cdn/me.png',
            }),
          },
        },
        {
          provide: MessageReactionsService,
          useValue: {
            reactionUpdated$,
            applyReactionEvent: vi.fn((msgs: MessageDTO[]) => msgs),
          },
        },
      ],
    });

    store = TestBed.inject(GroupHubStore);
  });

  it('loads group info and history, and computes member/admin metadata', () => {
    const history: MessageDTO[] = [
      { id: 'm1', conversationId: 'group-1', senderId: 'user-alice', text: 'Hi', status: 'sent' },
    ];
    groupServiceMock.loadGroupHistory.mockReturnValueOnce(of(history));

    store.loadGroup('group-1');

    expect(groupServiceMock.joinGroup).toHaveBeenCalledWith('group-1');
    expect(store.groupId()).toBe('group-1');
    expect(store.groupTitle()).toBe('Dev Team');
    expect(store.groupAvatarInitials()).toBe('DE');
    expect(store.isAdmin()).toBe(true);
    expect(store.members().length).toBe(2);
    expect(store.membersCount()).toBe(2);
    expect(store.messages()).toEqual(history);
    expect(store.getSenderDisplayName('user-alice')).toBe('Alice Smith');
    expect(store.getSenderAvatarUrl('user-alice')).toBe('https://cdn/alice.png');
    expect(store.getSenderInitials('user-alice')).toBe('AL');
  });

  it('extracts HTTP error message on invite failure and clears feedback when switching groups', () => {
    store.loadGroup('group-1');
    groupManagementMock.inviteMember.mockReturnValueOnce(
      throwError(() => new HttpErrorResponse({ error: { detail: 'User already invited' }, status: 400 }))
    );

    store.inviteMember('alice');

    expect(store.addMemberError()).toBe('User already invited');
    expect(store.isAddingMember()).toBe(false);

    store.loadGroup('group-2');
    expect(store.addMemberError()).toBeNull();
    expect(store.addMemberSuccess()).toBeNull();
  });

  it('refreshes sidebar, shows toast, and navigates home on leaveGroup', () => {
    store.loadGroup('group-1');

    store.leaveGroup();

    expect(groupManagementMock.leaveGroup).toHaveBeenCalledWith('group-1');
    expect(sidebarMock.refreshGroups).toHaveBeenCalledWith({ notifyNew: false });
    expect(toastMock.show).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Left group', type: 'info' })
    );
    expect(routerMock.navigate).toHaveBeenCalledWith(['/']);
  });

  it('reloads group info on matching groupsUpdated$ SignalR event', () => {
    store.loadGroup('group-1');
    const updatedGroup: GroupChatDTO = { ...sampleGroup, title: 'Renamed Team' };
    groupManagementMock.getGroup.mockReturnValueOnce(of(updatedGroup));

    groupsUpdated$.next('group-1');

    expect(store.groupTitle()).toBe('Renamed Team');
  });
});

import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of, Subject } from 'rxjs';
import { vi } from 'vitest';
import { AccountService } from '@account/service/account.service';
import { SidebarStore } from '../../friend-list/store/sidebar.store';
import { ConversationDTO } from '../../group-hub/dto/conversation.dto';
import { MessageDTO } from '../../shared/messaging/dto/message.dto';
import { MessageReactionsService } from '../../shared/messaging/reactions/service/message-reactions.service';
import {
  MessageReactionEvent,
  UserStatusEvent,
} from '../../shared/messaging/service/messaging.service';
import { LastChatStorageService } from '../../shared/services/last-chat-storage.service';
import { ToastService } from '../../shared/toast/service/toast.service';
import { PrivateHubService } from '../service/private-hub.service';
import { PrivateHubStore } from './private-hub.store';

describe('PrivateHubStore', () => {
  let store: InstanceType<typeof PrivateHubStore>;
  let userStatusChanged$: Subject<UserStatusEvent>;
  let friendsUpdated$: Subject<void>;
  let messageReceived$: Subject<MessageDTO>;
  let reactionUpdated$: Subject<MessageReactionEvent>;

  let chatServiceMock: {
    connectToHub: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    joinConversation: ReturnType<typeof vi.fn>;
    loadUserProfile: ReturnType<typeof vi.fn>;
    findDirectConversation: ReturnType<typeof vi.fn>;
    loadChatHistory: ReturnType<typeof vi.fn>;
    sendMessage: ReturnType<typeof vi.fn>;
    sendMessageWithAttachment: ReturnType<typeof vi.fn>;
    userStatusChanged$: Subject<UserStatusEvent>;
    friendsUpdated$: Subject<void>;
    messageReceived$: Subject<MessageDTO>;
  };

  let lastChatStorageMock: {
    get: ReturnType<typeof vi.fn>;
    set: ReturnType<typeof vi.fn>;
    clear: ReturnType<typeof vi.fn>;
  };

  let routerMock: { navigate: ReturnType<typeof vi.fn> };

  const activeConv: ConversationDTO = {
    id: 'conv-42',
    title: 'Direct',
    type: 'Direct',
    createdAt: '2026-10-20T12:00:00Z',
    members: [
      { userId: 'user-me', userName: 'me', displayName: 'Me', role: 'Member', status: 'Joined' },
      {
        userId: 'user-bob',
        userName: 'bob',
        displayName: 'Bob Ross',
        role: 'Member',
        status: 'Joined',
      },
    ],
  };

  beforeEach(() => {
    userStatusChanged$ = new Subject<UserStatusEvent>();
    friendsUpdated$ = new Subject<void>();
    messageReceived$ = new Subject<MessageDTO>();
    reactionUpdated$ = new Subject<MessageReactionEvent>();

    chatServiceMock = {
      connectToHub: vi.fn(),
      disconnect: vi.fn(),
      joinConversation: vi.fn().mockResolvedValue(undefined),
      loadUserProfile: vi.fn().mockReturnValue(
        of({
          id: 'user-bob',
          userName: 'bob',
          displayName: 'Bob Ross',
          profilePictureUrl: 'https://cdn/bob.png',
          isOnline: true,
        })
      ),
      findDirectConversation: vi.fn().mockReturnValue(of(activeConv)),
      loadChatHistory: vi.fn().mockReturnValue(of([])),
      sendMessage: vi.fn().mockResolvedValue('real-id'),
      sendMessageWithAttachment: vi.fn().mockResolvedValue('real-media-id'),
      userStatusChanged$,
      friendsUpdated$,
      messageReceived$,
    };

    lastChatStorageMock = {
      get: vi.fn().mockReturnValue(null),
      set: vi.fn(),
      clear: vi.fn(),
    };

    routerMock = { navigate: vi.fn() };

    TestBed.configureTestingModule({
      providers: [
        PrivateHubStore,
        { provide: PrivateHubService, useValue: chatServiceMock },
        { provide: LastChatStorageService, useValue: lastChatStorageMock },
        { provide: Router, useValue: routerMock },
        { provide: ToastService, useValue: { show: vi.fn() } },
        { provide: SidebarStore, useValue: { groupIdsSet: signal(new Set<string>()) } },
        {
          provide: AccountService,
          useValue: {
            currentUser: signal({
              id: 'user-me',
              email: 'me@example.com',
              userName: 'me',
              displayName: 'Me',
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

    store = TestBed.inject(PrivateHubStore);
  });

  it('loads profile, conversation, history, and persists lastChat via LastChatStorageService', () => {
    const history: MessageDTO[] = [
      { id: 'm1', conversationId: 'conv-42', senderId: 'user-bob', text: 'Hey!', status: 'sent' },
    ];
    chatServiceMock.loadChatHistory.mockReturnValueOnce(of(history));

    store.loadChat('bob');

    expect(lastChatStorageMock.set).toHaveBeenCalledWith('bob');
    expect(store.conversationId()).toBe('conv-42');
    expect(store.targetDisplayLabel()).toBe('Bob Ross');
    expect(store.targetAvatarInitials()).toBe('BO');
    expect(store.canSendMessages()).toBe(true);
    expect(store.isTargetOnline()).toBe(true);
    expect(store.messages()).toEqual(history);
    expect(chatServiceMock.joinConversation).toHaveBeenCalledWith('conv-42');
  });

  it('disables messaging and marks partner offline when partner leaves via friendsUpdated$', () => {
    store.loadChat('bob');
    expect(store.canSendMessages()).toBe(true);
    expect(store.isTargetOnline()).toBe(true);

    const leftConv: ConversationDTO = {
      ...activeConv,
      members: [
        activeConv.members[0],
        { ...activeConv.members[1], status: 'Left' },
      ],
    };
    chatServiceMock.findDirectConversation.mockReturnValueOnce(of(leftConv));

    friendsUpdated$.next();

    expect(store.canSendMessages()).toBe(false);
    expect(store.isTargetOnline()).toBe(false);
  });

  it('updates online status on userStatusChanged$ and redirects when conversation disappears', () => {
    store.loadChat('bob');

    userStatusChanged$.next({ userId: 'USER-BOB', isOnline: false });
    expect(store.isTargetOnline()).toBe(false);

    chatServiceMock.findDirectConversation.mockReturnValueOnce(of(null));
    friendsUpdated$.next();

    expect(routerMock.navigate).toHaveBeenCalledWith(['/']);
  });
});

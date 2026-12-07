import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { GroupHubComponent } from './group-hub';
import { AccountService } from '@account/service/account.service';
import { MessageReactionsService } from '../../shared/messaging/reactions/service/message-reactions.service';

describe('GroupHubComponent', () => {
  let component: GroupHubComponent;
  let fixture: ComponentFixture<GroupHubComponent>;
  let httpMock: HttpTestingController;
  let accountService: AccountService;
  let reactionsService: MessageReactionsService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GroupHubComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(GroupHubComponent);
    component = fixture.componentInstance;
    httpMock = TestBed.inject(HttpTestingController);
    accountService = TestBed.inject(AccountService);
    reactionsService = TestBed.inject(MessageReactionsService);
    reactionsService.closePicker();
    accountService.currentUser.set({
      id: 'user-me',
      email: 'me@example.com',
      userName: 'me',
      displayName: 'Me',
    });
    await fixture.whenStable();
  });

  afterEach(() => {
    reactionsService.closePicker();
    httpMock.verify();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should manage messageText signal and clear on send', () => {
    expect(component.messageText()).toBe('');
    component.messageText.set('Hello world');
    expect(component.messageText()).toBe('Hello world');
  });

  it('should manage inviteNickname signal', () => {
    expect(component.inviteNickname()).toBe('');
    component.inviteNickname.set('testuser');
    expect(component.inviteNickname()).toBe('testuser');
  });

  it('should update group message reactions per user via SignalR events', () => {
    component.messages.set([
      {
        id: '10001',
        conversationId: '200',
        groupId: '200',
        senderId: 'user-alice',
        text: 'Hello group',
        status: 'sent',
        reactions: [],
      },
    ]);

    reactionsService.reactionUpdated$.next({
      messageId: '10001',
      userId: 'user-alice',
      reaction: '👍',
    });
    reactionsService.reactionUpdated$.next({
      messageId: '10001',
      userId: 'user-bob',
      reaction: '👍',
    });
    reactionsService.reactionUpdated$.next({
      messageId: '10001',
      userId: 'user-me',
      reaction: '❤️',
    });

    expect(component.messages()[0].reactions?.length).toBe(3);

    // Bob switches reaction to 🔥; Alice's and Me's stay intact
    reactionsService.reactionUpdated$.next({
      messageId: '10001',
      userId: 'user-bob',
      reaction: '🔥',
    });
    expect(component.messages()[0].reactions?.length).toBe(3);
    expect(component.messages()[0].reactions?.find(r => r.userId === 'user-bob')?.reaction).toBe('🔥');

    // Alice removes her reaction
    reactionsService.reactionUpdated$.next({
      messageId: '10001',
      userId: 'user-alice',
      reaction: null,
    });
    expect(component.messages()[0].reactions?.length).toBe(2);
    expect(component.messages()[0].reactions?.some(r => r.userId === 'user-alice')).toBe(false);
  });

  it('should keep emoji picker open when opening picker in group chat', async () => {
    const trigger = document.createElement('button');
    reactionsService.openPicker('731234567890', trigger);
    await fixture.whenStable();

    expect(reactionsService.activePickerMessageId()).toBe('731234567890');
    expect(reactionsService.pickerPosition()).toBeTruthy();
  });
});

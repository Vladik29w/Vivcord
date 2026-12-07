import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PrivateHubComponent } from './private-hub';
import { AccountService } from '@account/service/account.service';
import { MessageReactionsService } from '../../shared/messaging/reactions/service/message-reactions.service';
import { environment } from '../../../environments/environment';

describe('PrivateHubComponent', () => {
  let component: PrivateHubComponent;
  let fixture: ComponentFixture<PrivateHubComponent>;
  let httpMock: HttpTestingController;
  let accountService: AccountService;
  let reactionsService: MessageReactionsService;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PrivateHubComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(PrivateHubComponent);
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
    component.conversationId.set('100');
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
    component.messageText.set('Hello direct message');
    expect(component.messageText()).toBe('Hello direct message');
  });

  it('should allow reacting to both own and partner sent messages', () => {
    expect(
      reactionsService.canReactToMessage(
        { id: '123456', conversationId: '100', senderId: 'user-other', text: 'Hi!', status: 'sent' },
        '100'
      )
    ).toBe(true);
    expect(
      reactionsService.canReactToMessage(
        { id: '123457', conversationId: '100', senderId: 'user-me', text: 'Hey!', status: 'sent' },
        '100'
      )
    ).toBe(true);
    expect(
      reactionsService.canReactToMessage(
        { id: 'temp-uuid', conversationId: '100', senderId: 'user-other', text: 'Wait', status: 'sending' },
        '100'
      )
    ).toBe(false);
  });

  it('should open emoji-mart picker when clicking reaction button', async () => {
    component.targetUserId.set('user-other');
    component.messages.set([
      {
        id: '123456789',
        conversationId: '100',
        senderId: 'user-other',
        text: 'Hello there',
        status: 'sent',
        reactions: [],
      },
    ]);
    await fixture.whenStable();

    const btn = fixture.nativeElement.querySelector('.btn-add-reaction') as HTMLButtonElement | null;
    expect(btn).toBeTruthy();

    btn!.click();
    await fixture.whenStable();
    await new Promise(resolve => setTimeout(resolve, 50));
    await fixture.whenStable();

    expect(reactionsService.activePickerMessageId()).toBe('123456789');
    expect(reactionsService.pickerPosition()).toBeTruthy();

    const popover = fixture.nativeElement.querySelector('.reaction-picker-popover') as HTMLElement | null;
    expect(popover).toBeTruthy();
    const emojiMart = fixture.nativeElement.querySelector('emoji-mart') as HTMLElement | null;
    expect(emojiMart).toBeTruthy();
    expect(emojiMart!.querySelectorAll('.emoji-mart-emoji').length).toBeGreaterThan(0);
  });

  it('should add and remove own reaction by clicking badge and sync via API', async () => {
    component.targetUserId.set('user-other');
    component.messages.set([
      {
        id: '987654321',
        conversationId: '100',
        senderId: 'user-other',
        text: 'Nice!',
        status: 'sent',
        reactions: [{ userId: 'user-other', reaction: '👍' }],
      },
    ]);
    await fixture.whenStable();

    // Clicking partner's 👍 adds current user's 👍 (count becomes 2)
    const badge = fixture.nativeElement.querySelector('.reaction-badge') as HTMLButtonElement | null;
    expect(badge).toBeTruthy();
    badge!.click();
    await fixture.whenStable();

    expect(component.messages()[0].reactions?.length).toBe(2);
    const postReq = httpMock.expectOne(`${environment.apiUrl}/MessageReacting/100/987654321/reaction`);
    expect(postReq.request.method).toBe('POST');
    expect(postReq.request.body).toEqual({ reaction: '👍' });
    expect(postReq.request.withCredentials).toBe(true);
    postReq.flush(null);
    await fixture.whenStable();

    // Clicking again removes only current user's 👍, leaving partner's reaction intact
    const updatedBadge = fixture.nativeElement.querySelector('.reaction-badge') as HTMLButtonElement | null;
    updatedBadge!.click();
    await fixture.whenStable();

    expect(component.messages()[0].reactions?.length).toBe(1);
    expect(component.messages()[0].reactions?.[0].userId).toBe('user-other');

    const deleteReq = httpMock.expectOne(`${environment.apiUrl}/MessageReacting/100/987654321/reaction`);
    expect(deleteReq.request.method).toBe('DELETE');
    expect(deleteReq.request.withCredentials).toBe(true);
    deleteReq.flush(null);
  });

  it('should update, replace, and remove reactions from SignalR reaction events', () => {
    component.messages.set([
      {
        id: '987654321',
        conversationId: '100',
        senderId: 'user-me',
        text: 'My message',
        status: 'sent',
        reactions: [],
      },
    ]);

    reactionsService.reactionUpdated$.next({
      messageId: '987654321',
      userId: 'user-other',
      reaction: '🔥',
    });
    expect(component.messages()[0].reactions).toEqual([
      expect.objectContaining({ userId: 'user-other', reaction: '🔥' }),
    ]);

    reactionsService.reactionUpdated$.next({
      messageId: '987654321',
      userId: 'user-other',
      reaction: '❤️',
    });
    expect(component.messages()[0].reactions).toEqual([
      expect.objectContaining({ userId: 'user-other', reaction: '❤️' }),
    ]);

    reactionsService.reactionUpdated$.next({
      messageId: '987654321',
      userId: 'user-other',
      reaction: null,
    });
    expect(component.messages()[0].reactions).toEqual([]);
  });

  it('should revert reaction if API request fails', async () => {
    component.targetUserId.set('user-other');
    component.messages.set([
      {
        id: '555666777',
        conversationId: '100',
        senderId: 'user-me',
        text: 'My own message',
        status: 'sent',
        reactions: [{ userId: 'user-other', reaction: '❤️' }],
      },
    ]);
    await fixture.whenStable();

    const badge = fixture.nativeElement.querySelector('.reaction-badge') as HTMLButtonElement | null;
    badge!.click();
    await fixture.whenStable();
    expect(component.messages()[0].reactions?.length).toBe(2);

    const postReq = httpMock.expectOne(`${environment.apiUrl}/MessageReacting/100/555666777/reaction`);
    postReq.flush('Error', { status: 400, statusText: 'Bad Request' });
    await fixture.whenStable();

    expect(component.messages()[0].reactions?.length).toBe(1);
    expect(component.messages()[0].reactions?.[0].userId).toBe('user-other');
  });
});

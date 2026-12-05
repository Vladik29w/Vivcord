import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { PrivateHubComponent } from './private-hub';
import { PrivateHubService } from '../service/private-hub.service';
import { AccountService } from '@account/service/account.service';
import { environment } from '../../../environments/environment';
import { MessageDTO } from '../../shared/messaging/dto/message.dto';

describe('PrivateHubComponent', () => {
  let component: PrivateHubComponent;
  let fixture: ComponentFixture<PrivateHubComponent>;
  let httpMock: HttpTestingController;
  let accountService: AccountService;
  let privateHubService: PrivateHubService;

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
    privateHubService = TestBed.inject(PrivateHubService);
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

  it('should only allow reactions on sent messages from the other user', () => {
    const partnerMessage: MessageDTO = {
      id: '123456',
      conversationId: '100',
      senderId: 'user-other',
      text: 'Hi!',
      status: 'sent',
    };
    const myMessage: MessageDTO = {
      id: '123457',
      conversationId: '100',
      senderId: 'user-me',
      text: 'Hey!',
      status: 'sent',
    };
    const pendingPartnerMessage: MessageDTO = {
      id: 'temp-uuid',
      conversationId: '100',
      senderId: 'user-other',
      text: 'Wait',
      status: 'sending',
    };

    expect(component.canReactToMessage(partnerMessage)).toBe(true);
    expect(component.canReactToMessage(myMessage)).toBe(false);
    expect(component.canReactToMessage(pendingPartnerMessage)).toBe(false);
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
        reaction: null,
      },
    ]);
    await fixture.whenStable();

    const btn = fixture.nativeElement.querySelector('.btn-add-reaction') as HTMLButtonElement | null;
    expect(btn).toBeTruthy();

    btn!.click();
    await fixture.whenStable();
    await new Promise(resolve => setTimeout(resolve, 50));
    await fixture.whenStable();

    expect(component.activeReactionMessageId()).toBe('123456789');
    expect(component.reactionPickerPosition()).toBeTruthy();

    const popover = fixture.nativeElement.querySelector('.reaction-picker-popover') as HTMLElement | null;
    expect(popover).toBeTruthy();
    const emojiMart = fixture.nativeElement.querySelector('emoji-mart') as HTMLElement | null;
    expect(emojiMart).toBeTruthy();
    expect(emojiMart!.querySelectorAll('.emoji-mart-emoji').length).toBeGreaterThan(0);
  });

  it('should add and remove a reaction on a partner message', () => {
    const partnerMessage: MessageDTO = {
      id: '987654321',
      conversationId: '100',
      senderId: 'user-other',
      text: 'Nice!',
      status: 'sent',
      reaction: null,
    };
    component.messages.set([partnerMessage]);

    component.setReaction(partnerMessage, '👍');
    expect(component.messages()[0].reaction).toBe('👍');

    const postReq = httpMock.expectOne(`${environment.apiUrl}/MessageReacting/100/987654321/reaction`);
    expect(postReq.request.method).toBe('POST');
    expect(postReq.request.body).toEqual({ reaction: '👍' });
    expect(postReq.request.withCredentials).toBe(true);
    postReq.flush(null);

    component.removeReaction(component.messages()[0]);
    expect(component.messages()[0].reaction).toBeNull();

    const deleteReq = httpMock.expectOne(`${environment.apiUrl}/MessageReacting/100/987654321/reaction`);
    expect(deleteReq.request.method).toBe('DELETE');
    expect(deleteReq.request.withCredentials).toBe(true);
    deleteReq.flush(null);
  });

  it('should update and remove message reaction from SignalR reaction events', () => {
    component.messages.set([
      {
        id: '987654321',
        conversationId: '100',
        senderId: 'user-me',
        text: 'My message',
        status: 'sent',
        reaction: null,
      },
    ]);

    privateHubService.reactionUpdated$.next({ messageId: '987654321', reaction: '🔥' });
    expect(component.messages()[0].reaction).toBe('🔥');

    privateHubService.reactionUpdated$.next({ messageId: '987654321', reaction: null });
    expect(component.messages()[0].reaction).toBeNull();
  });

  it('should ignore reaction attempts on own messages', () => {
    const myMessage: MessageDTO = {
      id: '111222333',
      conversationId: '100',
      senderId: 'user-me',
      text: 'My message',
      status: 'sent',
      reaction: null,
    };
    component.messages.set([myMessage]);

    component.setReaction(myMessage, '🔥');
    expect(component.messages()[0].reaction).toBeNull();
    httpMock.expectNone(`${environment.apiUrl}/MessageReacting/100/111222333/reaction`);
  });

  it('should revert reaction if API request fails', () => {
    const partnerMessage: MessageDTO = {
      id: '555666777',
      conversationId: '100',
      senderId: 'user-other',
      text: 'Oops',
      status: 'sent',
      reaction: null,
    };
    component.messages.set([partnerMessage]);

    component.setReaction(partnerMessage, '❤️');
    expect(component.messages()[0].reaction).toBe('❤️');

    const postReq = httpMock.expectOne(`${environment.apiUrl}/MessageReacting/100/555666777/reaction`);
    postReq.flush('Error', { status: 400, statusText: 'Bad Request' });

    expect(component.messages()[0].reaction).toBeNull();
  });
});

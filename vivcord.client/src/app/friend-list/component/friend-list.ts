import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map } from 'rxjs';
import { GroupChatDTO } from '../../group-hub/dto/conversation.dto';
import { VoiceChatComponent } from '../../voice-chat/component/voice-chat/voice-chat';
import { PendingFriendRequest } from '../dto/friend-list.dto';
import { SidebarStore } from '../store/sidebar.store';

@Component({
  selector: 'app-friend-list',
  standalone: true,
  imports: [VoiceChatComponent],
  templateUrl: './friend-list.html',
  styleUrl: './friend-list.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FriendListComponent {
  private readonly router = inject(Router);
  public readonly store = inject(SidebarStore);

  private readonly currentUrl = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map(event => event.urlAfterRedirects || event.url)
    ),
    { initialValue: this.router.url }
  );

  acceptFriendRequest(req: PendingFriendRequest, event: Event): void {
    event.stopPropagation();
    this.store.acceptFriendRequest(req);
  }

  declineFriendRequest(req: PendingFriendRequest, event: Event): void {
    event.stopPropagation();
    this.store.declineFriendRequest(req);
  }

  cancelFriendRequest(req: PendingFriendRequest, event: Event): void {
    event.stopPropagation();
    this.store.cancelFriendRequest(req);
  }

  removeFriend(userName: string, event: Event): void {
    event.stopPropagation();
    this.store.removeFriend({
      userName,
      isActiveChat: this.isChatActive(userName),
    });
  }

  acceptGroupInvite(group: GroupChatDTO, event: Event): void {
    event.stopPropagation();
    this.store.acceptGroupInvite(group);
  }

  declineGroupInvite(group: GroupChatDTO, event: Event): void {
    event.stopPropagation();
    this.store.declineGroupInvite(group);
  }

  navigateToChat(userName: string): void {
    this.router.navigate(['/chat', userName]);
  }

  navigateToGroup(groupId: string): void {
    this.router.navigate(['/group', groupId]);
  }

  navigateToProfile(): void {
    if (this.router.url.includes('/profile')) {
      const lastChat = localStorage.getItem('lastChat');
      if (lastChat) {
        this.router.navigate(['/chat', lastChat]);
      } else {
        this.router.navigate(['/']);
      }
    } else {
      this.router.navigate(['/profile']);
    }
  }

  isChatActive(userName: string): boolean {
    return this.currentUrl().toLowerCase() === `/chat/${userName.toLowerCase()}`;
  }

  isGroupActive(groupId: string): boolean {
    return this.currentUrl().toLowerCase() === `/group/${String(groupId).toLowerCase()}`;
  }

  getInitials(name: string): string {
    return (name ? name.substring(0, 2) : '??').toUpperCase();
  }
}

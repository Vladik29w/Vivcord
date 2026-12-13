import { computed, Signal } from '@angular/core';
import { signalStoreFeature, type, withComputed, withMethods, withState } from '@ngrx/signals';
import { getInitials } from '../../../shared/utils/avatar.util';
import { ConversationMemberDTO, GroupChatDTO } from '../../dto/conversation.dto';

export interface GroupMembersState {
  groupInfo: GroupChatDTO | null;
}

const initialMembersState: GroupMembersState = {
  groupInfo: null,
};

/**
 * SignalStore feature responsible for holding group info and deriving group metadata,
 * member lookups, permissions, and sender/member display formatting.
 */
export function withGroupMembers() {
  return signalStoreFeature(
    type<{
      state: {
        conversationId: string | null;
      };
      props: {
        senderId: Signal<string | undefined>;
        currentUserNickname: Signal<string>;
        myProfilePictureUrl: Signal<string | null>;
        myAvatarInitials: Signal<string>;
      };
      methods: {
        isMyMessage: (msgSenderId: string) => boolean;
      };
    }>(),
    withState(initialMembersState),
    withComputed(({ conversationId, groupInfo, senderId, currentUserNickname }) => {
      const groupTitle = computed(() => {
        const info = groupInfo();
        return info?.title || `Group #${conversationId()}`;
      });

      const members = computed(() =>
        (groupInfo()?.members ?? []).filter(m => m.status !== 'Left')
      );

      const membersMap = computed(() => {
        const map = new Map<string, ConversationMemberDTO>();
        for (const m of members()) {
          map.set(m.userId.toLowerCase(), m);
        }
        return map;
      });

      return {
        groupTitle,
        groupAvatarInitials: computed(() => getInitials(groupTitle(), 'GP')),
        members,
        membersMap,
        membersCount: computed(() => members().filter(m => m.status === 'Joined').length),
        isAdmin: computed(() => {
          const info = groupInfo();
          const me = senderId();
          if (!info || !me) return false;
          const myMember = info.members.find(
            m => m.userId.toLowerCase() === me.toLowerCase() && m.status !== 'Left'
          );
          return myMember?.role === 'Admin';
        }),
        reactionUserNames: computed<ReadonlyMap<string, string>>(() => {
          const map = new Map<string, string>();
          for (const [id, member] of membersMap().entries()) {
            map.set(id, member.displayName);
          }
          const myId = senderId();
          if (myId) {
            map.set(myId.toLowerCase(), currentUserNickname());
          }
          return map;
        }),
      };
    }),
    withMethods(store => {
      const getSenderDisplayName = (senderId?: string, fallbackName?: string): string => {
        if (senderId && store.isMyMessage(senderId)) {
          return store.currentUserNickname();
        }
        if (!senderId) return fallbackName || 'Unknown';
        const member = store.membersMap().get(senderId.toLowerCase());
        if (member) {
          return member.displayName;
        }
        return fallbackName || senderId;
      };

      return {
        getSenderDisplayName,

        getMemberInitials(name?: string): string {
          return getInitials(name, 'U');
        },

        getSenderAvatarUrl(senderId?: string, fallbackAvatarUrl?: string | null): string | null {
          if (senderId && store.isMyMessage(senderId)) {
            const myPic = store.myProfilePictureUrl();
            return myPic?.trim() ? myPic : null;
          }
          if (fallbackAvatarUrl?.trim()) {
            return fallbackAvatarUrl.trim();
          }
          if (!senderId) return null;
          const member = store.membersMap().get(senderId.toLowerCase());
          const pic = member?.profilePictureUrl;
          return pic?.trim() ? pic : null;
        },

        getSenderInitials(senderId?: string, fallbackName?: string): string {
          if (senderId && store.isMyMessage(senderId)) {
            return store.myAvatarInitials();
          }
          return getInitials(getSenderDisplayName(senderId, fallbackName), 'U');
        },
      };
    })
  );
}

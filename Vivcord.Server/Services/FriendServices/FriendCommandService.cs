using ErrorOr;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Vivcord.Server.DbContext;
using Vivcord.Server.DTO;
using Vivcord.Server.Hubs;
using Vivcord.Server.Mappers;
using Vivcord.Server.Models;

namespace Vivcord.Server.Services.FriendCommandService;

public interface IFriendCommandService
{
    Task<ErrorOr<ConversationDto>> SendFriendRequestAsync(Guid userId, string targetUsername, CancellationToken ct = default);
    Task<ErrorOr<Success>> AcceptFriendRequestAsync(Guid userId, long conversationId, CancellationToken ct = default);
    Task<ErrorOr<Success>> DeclineFriendRequestAsync(Guid userId, long conversationId, CancellationToken ct = default);
    Task<ErrorOr<Success>> CancelFriendRequestAsync(Guid userId, long conversationId, CancellationToken ct = default);
    Task<ErrorOr<Success>> RemoveFriendAsync(Guid userId, string friendUsername, CancellationToken ct = default);
}

public class FriendCommandService(
    MainDbContext dbContext,
    IConversationCommandService commandService,
    IUserStatusService? userStatusService = null,
    IHubContext<ChatHub>? hubContext = null) : IFriendCommandService
{
    private async Task<List<Guid>> GetConversationMemberIdsAsync(long conversationId, CancellationToken ct)
    {
        return await dbContext.ConversationMembers
            .AsNoTracking()
            .Where(m => m.ConversationId == conversationId)
            .Select(m => m.UserId)
            .Distinct()
            .ToListAsync(ct);
    }

    private async Task NotifyFriendsUpdatedAsync(IEnumerable<Guid> userIds, CancellationToken ct = default)
    {
        if (hubContext is null) return;
        var ids = userIds.Select(id => id.ToString()).Distinct().ToList();
        if (ids.Count > 0)
        {
            await hubContext.Clients.Users(ids).SendAsync("FriendsUpdated", cancellationToken: ct);
        }
    }

    private async Task<ErrorOr<Success>> ExecuteFriendRequestActionAsync(long conversationId, Func<Task<ErrorOr<Success>>> action, CancellationToken ct)
    {
        var memberIds = await GetConversationMemberIdsAsync(conversationId, ct);
        var result = await action();
        if (!result.IsError)
            await NotifyFriendsUpdatedAsync(memberIds, ct);

        return result;
    }

    public async Task<ErrorOr<ConversationDto>> SendFriendRequestAsync(Guid userId, string targetUsername, CancellationToken ct = default)
    {
        var targetUserId = await dbContext.Users
            .Where(u => u.UserName == targetUsername)
            .Select(u => (Guid?)u.Id)
            .FirstOrDefaultAsync(ct);
        if (targetUserId is not Guid targetId)
            return Error.NotFound("User.NotFound", $"User '{targetUsername}' not found.");

        if (userId == targetId)
            return Error.Conflict("Friend.Self", "You cannot send a friend request to yourself.");

        var pairKey = ConversationCommandService.GenerateDirectPairKey(userId, targetId);

        var existingConv = await dbContext.Conversations
            .Include(c => c.Members).ThenInclude(m => m.User)
            .FirstOrDefaultAsync(c => c.DirectPairKey == pairKey, ct);

        if (existingConv is not null)
        {
            var senderMember = existingConv.Members.FirstOrDefault(m => m.UserId == userId);
            var targetMember = existingConv.Members.FirstOrDefault(m => m.UserId == targetId);

            if (senderMember is not null && targetMember is not null)
            {
                if (senderMember.Status is MemberStatus.Joined && targetMember.Status is MemberStatus.Joined)
                    return Error.Conflict("Friend.AlreadyFriends", "You are already friends.");

                if (senderMember.Status is MemberStatus.Pending && targetMember.Status is MemberStatus.Joined)
                {
                    senderMember.Status = MemberStatus.Joined;
                    senderMember.JoinedAt = DateTimeOffset.UtcNow;
                    await dbContext.SaveChangesAsync(ct);
                    await NotifyFriendsUpdatedAsync([userId, targetId], ct);
                    return ConversationMapperly.Instance.ToDto(existingConv);
                }

                if (senderMember.Status is MemberStatus.Joined && targetMember.Status is MemberStatus.Pending)
                    return Error.Conflict("Friend.AlreadyPending", "Friend request is already pending.");

                senderMember.Status = MemberStatus.Joined;
                senderMember.JoinedAt = DateTimeOffset.UtcNow;
                targetMember.Status = MemberStatus.Pending;
                targetMember.InvitedById = userId;
                targetMember.JoinedAt = null;

                await dbContext.SaveChangesAsync(ct);
                await NotifyFriendsUpdatedAsync([userId, targetId], ct);
                return ConversationMapperly.Instance.ToDto(existingConv);
            }
        }

        var request = new CreateConversationReqDto(
            Type: ConversationType.Direct,
            Title: null,
            DirectPairKey: pairKey,
            InitialMembers:
            [
                new ConversationMember
                {
                    UserId = userId,
                    Role = RoleType.Member,
                    Status = MemberStatus.Joined,
                    JoinedAt = DateTimeOffset.UtcNow,
                    CreatedAt = DateTimeOffset.UtcNow
                },
                new ConversationMember
                {
                    UserId = targetId,
                    Role = RoleType.Member,
                    Status = MemberStatus.Pending,
                    InvitedById = userId,
                    JoinedAt = null,
                    CreatedAt = DateTimeOffset.UtcNow
                }
            ]
        );

        var created = await commandService.CreateConversationAsync(request, ct);
        if (!created.IsError)
            await NotifyFriendsUpdatedAsync([userId, targetId], ct);

        return created;
    }

    public Task<ErrorOr<Success>> AcceptFriendRequestAsync(Guid userId, long conversationId, CancellationToken ct = default) =>
        ExecuteFriendRequestActionAsync(
            conversationId,
            () => commandService.JoinConversationAsync(userId, conversationId, ConversationType.Direct, ct),
            ct);

    public Task<ErrorOr<Success>> DeclineFriendRequestAsync(Guid userId, long conversationId, CancellationToken ct = default) =>
        ExecuteFriendRequestActionAsync(
            conversationId,
            () => commandService.RemoveFromConversationAsync(userId, conversationId, ConversationType.Direct, ct),
            ct);

    public Task<ErrorOr<Success>> CancelFriendRequestAsync(Guid userId, long conversationId, CancellationToken ct = default) =>
        ExecuteFriendRequestActionAsync(
            conversationId,
            () => commandService.RemoveFromConversationAsync(userId, conversationId, ConversationType.Direct, ct),
            ct);

    public async Task<ErrorOr<Success>> RemoveFriendAsync(Guid userId, string friendUsername, CancellationToken ct = default)
    {
        var friendUser = await dbContext.Users.AsNoTracking().FirstOrDefaultAsync(u => u.UserName == friendUsername, ct);
        if (friendUser is null)
            return Error.NotFound("User.NotFound", $"User '{friendUsername}' not found.");

        var pairKey = ConversationCommandService.GenerateDirectPairKey(userId, friendUser.Id);
        var conversation = await dbContext.Conversations
            .AsNoTracking()
            .FirstOrDefaultAsync(c => c.DirectPairKey == pairKey, ct);

        if (conversation is null)
            return Error.NotFound("Friend.NotFound", "User not found or not in your friend list.");

        var result = await commandService.RemoveFromConversationAsync(userId, conversation.Id, ConversationType.Direct, ct);
        if (!result.IsError)
            await NotifyFriendsUpdatedAsync([userId, friendUser.Id], ct);

        return result;
    }
}

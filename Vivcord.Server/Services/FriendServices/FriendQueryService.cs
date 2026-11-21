using ErrorOr;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using Vivcord.Server.DbContext;
using Vivcord.Server.DTO;
using Vivcord.Server.Hubs;
using Vivcord.Server.Mappers;
using Vivcord.Server.Models;

namespace Vivcord.Server.Services.FriendQueryService;

public interface IFriendQueryService//CQRS separation maybe?
{
    Task<ErrorOr<IReadOnlyList<FriendDTO>>> GetFriendListAsync(Guid userId, CancellationToken ct = default);
    Task<ErrorOr<IReadOnlyList<PendingFriendRequestDto>>> GetIncomingRequestsAsync(Guid userId, CancellationToken ct = default);
    Task<ErrorOr<IReadOnlyList<PendingFriendRequestDto>>> GetOutgoingRequestsAsync(Guid userId, CancellationToken ct = default);
    Task<IReadOnlyList<Guid>> GetFriendIdsAsync(Guid userId, CancellationToken ct = default);
}

public class FriendQueryService(
    MainDbContext dbContext,
    IConversationCommandService commandService,
    IUserStatusService? userStatusService = null,
    IHubContext<ChatHub>? hubContext = null) : IFriendQueryService
{
    public async Task<ErrorOr<IReadOnlyList<FriendDTO>>> GetFriendListAsync(Guid userId, CancellationToken ct = default)
    {
        // Direct conversations where current user is Joined and the request is not Pending
        // (if the other user Left, current user still sees the conversation until they also remove it)
        var directConversations = await dbContext.Conversations
            .AsNoTracking()
            .Where(c => c.Type == ConversationType.Direct &&
                        c.Members.Count == 2 &&
                        c.Members.Any(m => m.UserId == userId && m.Status == MemberStatus.Joined) &&
                        c.Members.All(m => m.Status != MemberStatus.Pending))
            .Include(c => c.Members).ThenInclude(m => m.User)
            .ToListAsync(ct);

        var friends = directConversations.Select(c =>
        {
            var friendMember = c.Members.First(m => m.UserId != userId);
            var friendUser = friendMember.User;
            var isFriendOnline = friendMember.Status == MemberStatus.Joined &&
                                 (userStatusService?.IsUserActive(friendUser.Id) ?? false);
            return new FriendDTO(
                friendUser.Id,
                friendUser.UserName!,
                !string.IsNullOrWhiteSpace(friendUser.DisplayName) ? friendUser.DisplayName : friendUser.UserName,
                friendUser.ProfilePictureUrl,
                isFriendOnline,
                c.Id
            );
        }).ToList();

        return friends;
    }

    public async Task<ErrorOr<IReadOnlyList<PendingFriendRequestDto>>> GetIncomingRequestsAsync(Guid userId, CancellationToken ct = default)
    {
        var conversations = await dbContext.Conversations
            .AsNoTracking()
            .Where(c => c.Type == ConversationType.Direct &&
                        c.Members.Any(m => m.UserId == userId && m.Status == MemberStatus.Pending))
            .Include(c => c.Members).ThenInclude(m => m.User)
            .ToListAsync(ct);

        var dtos = conversations.Select(c =>
        {
            var senderMember = c.Members.First(m => m.UserId != userId);
            var currentMember = c.Members.First(m => m.UserId == userId);
            var sender = senderMember.User;
            return new PendingFriendRequestDto(
                c.Id,
                sender.Id,
                sender.UserName!,
                sender.DisplayName,
                sender.ProfilePictureUrl,
                currentMember.CreatedAt
            );
        }).ToList();

        return dtos;
    }

    public async Task<ErrorOr<IReadOnlyList<PendingFriendRequestDto>>> GetOutgoingRequestsAsync(Guid userId, CancellationToken ct = default)
    {
        var conversations = await dbContext.Conversations
            .AsNoTracking()
            .Where(c => c.Type == ConversationType.Direct &&
                        c.Members.Any(m => m.UserId == userId && m.Status == MemberStatus.Joined) &&
                        c.Members.Any(m => m.UserId != userId && m.Status == MemberStatus.Pending && m.InvitedById == userId))
            .Include(c => c.Members).ThenInclude(m => m.User)
            .ToListAsync(ct);

        var dtos = conversations.Select(c =>
        {
            var targetMember = c.Members.First(m => m.UserId != userId);
            var target = targetMember.User;
            return new PendingFriendRequestDto(
                c.Id,
                target.Id,
                target.UserName!,
                target.DisplayName,
                target.ProfilePictureUrl,
                c.CreatedAt
            );
        }).ToList();

        return dtos;
    }

    public async Task<IReadOnlyList<Guid>> GetFriendIdsAsync(Guid userId, CancellationToken ct = default)
    {
        return await dbContext.ConversationMembers
            .AsNoTracking()
            .Where(cm => cm.UserId == userId && cm.Status == MemberStatus.Joined && cm.Conversation.Type == ConversationType.Direct)
            .SelectMany(cm => cm.Conversation.Members)
            .Where(m => m.UserId != userId && m.Status == MemberStatus.Joined)
            .Select(m => m.UserId)
            .Distinct()
            .ToListAsync(ct);
    }
}

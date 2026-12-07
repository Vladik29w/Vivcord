using System.Globalization;
using ErrorOr;
using Microsoft.EntityFrameworkCore;
using Vivcord.Server.DbContext;
using Vivcord.Server.Models;

namespace Vivcord.Server.Services.MessagingServices
{
    public interface IMessageReactingService
    {
        Task<ErrorOr<Success>> ReactToMessage(long conversationId, long messageId, Guid userId, string reaction, CancellationToken cancellationToken = default);
        Task<ErrorOr<Success>> RemoveReactionFromMessage(long conversationId, long messageId, Guid userId, CancellationToken cancellationToken = default);
    }

    public class MessageReactingService(MainDbContext dbContext) : IMessageReactingService
    {
        public async Task<ErrorOr<Success>> ReactToMessage(
            long conversationId,
            long messageId,
            Guid userId,
            string reaction,
            CancellationToken cancellationToken = default)
        {
            bool isSingleElement = !string.IsNullOrWhiteSpace(reaction)
                && reaction.Length <= 32
                && StringInfo.GetNextTextElementLength(reaction) == reaction.Length;

            if (!isSingleElement)
                return Error.Validation("Reaction.Invalid", "Reaction must be a single emoji.");

            var messageState = await dbContext.Messages
                .AsNoTracking()
                .Where(m => m.Id == messageId && m.ConversationId == conversationId)
                .Select(m => new
                {
                    IsActiveMember = m.Conversation.Members.Any(cm => cm.UserId == userId && cm.Status == MemberStatus.Joined),
                    HasReaction = m.Reactions.Any(r => r.UserId == userId)
                })
                .FirstOrDefaultAsync(cancellationToken);

            if (messageState is null)
                return Error.NotFound("Message.NotFound", "Message was not found in this conversation.");

            if (!messageState.IsActiveMember)
                return Error.Forbidden("Conversation.Forbidden", "You are not an active member of this conversation.");

            var now = DateTimeOffset.UtcNow;

            if (messageState.HasReaction)
            {
                int rowsAffected = await dbContext.MessageReactions
                    .Where(r => r.MessageId == messageId && r.UserId == userId)
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(r => r.Reaction, reaction)
                        .SetProperty(r => r.CreatedAt, now),
                        cancellationToken);

                if (rowsAffected == 0)
                    return Error.NotFound("Reaction.NotFound", "Reaction was not found on this message.");

                var tracked = dbContext.MessageReactions.Local
                    .FirstOrDefault(r => r.MessageId == messageId && r.UserId == userId);
                if (tracked is not null)
                {
                    tracked.Reaction = reaction;
                    tracked.CreatedAt = now;
                }

                return Result.Success;
            }

            var messageReaction = new MessageReaction
            {
                MessageId = messageId,
                UserId = userId,
                Reaction = reaction,
                CreatedAt = now
            };

            dbContext.MessageReactions.Add(messageReaction);

            try
            {
                await dbContext.SaveChangesAsync(cancellationToken);
            }
            catch (DbUpdateException)
            {
                dbContext.Entry(messageReaction).State = EntityState.Detached;

                await dbContext.MessageReactions
                    .Where(r => r.MessageId == messageId && r.UserId == userId)
                    .ExecuteUpdateAsync(s => s
                        .SetProperty(r => r.Reaction, reaction)
                        .SetProperty(r => r.CreatedAt, now),
                        cancellationToken);
            }

            return Result.Success;
        }

        public async Task<ErrorOr<Success>> RemoveReactionFromMessage(
            long conversationId,
            long messageId,
            Guid userId,
            CancellationToken cancellationToken = default)
        {
            var messageState = await dbContext.Messages
                .AsNoTracking()
                .Where(m => m.Id == messageId && m.ConversationId == conversationId)
                .Select(m => new
                {
                    IsActiveMember = m.Conversation.Members.Any(cm => cm.UserId == userId && cm.Status == MemberStatus.Joined),
                    HasOwnReaction = m.Reactions.Any(r => r.UserId == userId),
                    HasAnyReaction = m.Reactions.Any()
                })
                .FirstOrDefaultAsync(cancellationToken);

            if (messageState is null)
                return Error.NotFound("Message.NotFound", "Message was not found in this conversation.");

            if (!messageState.IsActiveMember)
                return Error.Forbidden("Conversation.Forbidden", "You are not an active member of this conversation.");

            if (!messageState.HasOwnReaction)
            {
                if (messageState.HasAnyReaction)
                    return Error.Forbidden("Reaction.Forbidden", "You can only remove your own reaction.");

                return Error.NotFound("Reaction.NotFound", "Reaction was not found on this message.");
            }

            int rowsAffected = await dbContext.MessageReactions
                .Where(r => r.MessageId == messageId && r.UserId == userId)
                .ExecuteDeleteAsync(cancellationToken);

            var tracked = dbContext.MessageReactions.Local
                .FirstOrDefault(r => r.MessageId == messageId && r.UserId == userId);
            if (tracked is not null)
                dbContext.Entry(tracked).State = EntityState.Detached;

            if (rowsAffected > 0)
                return Result.Success;

            return Error.NotFound("Reaction.NotFound", "Reaction was not found on this message.");
        }
    }
}

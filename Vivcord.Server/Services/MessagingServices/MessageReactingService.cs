using ErrorOr;
using Microsoft.EntityFrameworkCore;
using Vivcord.Server.DbContext;
using System.Globalization;
using Microsoft.AspNetCore.Components.Web;

namespace Vivcord.Server.Services.MessagingServices//only for private chats for now
{
    public interface IMessageReactingService
    {
        Task<ErrorOr<Success>> ReactToMessage(long conversationId, long messageId, string reaction);
        Task<ErrorOr<Success>> RemoveReactionFromMessage(long conversationId, long messageId);
    }

    public class MessageReactingService(MainDbContext dbContext) : IMessageReactingService
    {
        public async Task<ErrorOr<Success>> ReactToMessage(long conversationId, long messageId, string reaction)
        {
            bool isEmoji = !string.IsNullOrWhiteSpace(reaction) && StringInfo.GetNextTextElementLength(reaction) == reaction.Length;

            if (isEmoji is false)
                return Error.Validation("Invalid reaction", "Reaction must be a single emoji");

            int rowsAffected = await dbContext.Messages
                .Where(m => m.Id == messageId && m.ConversationId == conversationId)
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.Reaction, reaction));

            if (rowsAffected > 0)
                return Result.Success;

            return Error.NotFound("Error whiled reacting to message");
        }
        public async Task<ErrorOr<Success>> RemoveReactionFromMessage(long conversationId, long messageId)
        {
            int rowsAffected = await dbContext.Messages
                .Where(m => m.Id == messageId && m.ConversationId == conversationId)
                .ExecuteUpdateAsync(s => s.SetProperty(m => m.Reaction, (string?)null));

            if (rowsAffected > 0)
                return Result.Success;

            return Error.NotFound("Error whiled deleting reaction from message");
        }
    }
}

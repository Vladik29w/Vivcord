using ErrorOr;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Vivcord.Server.Controllers.Main;
using Vivcord.Server.Services.MessagingServices;

namespace Vivcord.Server.Controllers;

[ApiController]
[Route("[controller]")]
[Authorize]
public class MessageReactingController(IMessageReactingService messageReactingService) : ApiMainController
{
    [HttpPost("{conversationId:long}/{messageId:long}/reaction")]
    public async Task<IActionResult> ReactToMessage(long conversationId, long messageId, [FromBody] ReactToMessageRequest request)
    {
        if (CurrentUserId is null)
            return Unauthorized();

        if (string.IsNullOrWhiteSpace(request.Reaction))
            return Problem(Error.Validation("Reaction.Invalid", "Reaction is required."));

        var result = await messageReactingService.ReactToMessage(
            conversationId,
            messageId,
            CurrentUserId.Value,
            request.Reaction,
            HttpContext.RequestAborted);
        return result.Match(_ => Ok(), Problem);
    }

    [HttpDelete("{conversationId:long}/{messageId:long}/reaction")]
    public async Task<IActionResult> RemoveReactionFromMessage(long conversationId, long messageId)
    {
        if (CurrentUserId is null)
            return Unauthorized();

        var result = await messageReactingService.RemoveReactionFromMessage(
            conversationId,
            messageId,
            CurrentUserId.Value,
            HttpContext.RequestAborted);
        return result.Match(_ => Ok(), Problem);
    }
}

public sealed record ReactToMessageRequest(string Reaction);

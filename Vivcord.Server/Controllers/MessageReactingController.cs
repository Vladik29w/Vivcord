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
        if (string.IsNullOrWhiteSpace(request.Reaction))
            return Problem(Error.Validation("Invalid reaction", "Reaction is required."));

        var result = await messageReactingService.ReactToMessage(conversationId, messageId, request.Reaction);
        return result.Match(_ => Ok(), Problem);
    }

    [HttpDelete("{conversationId:long}/{messageId:long}/reaction")]
    public async Task<IActionResult> RemoveReactionFromMessage(long conversationId, long messageId)
    {
        var result = await messageReactingService.RemoveReactionFromMessage(conversationId, messageId);
        return result.Match(_ => Ok(), Problem);
    }
}

public sealed record ReactToMessageRequest(string Reaction);

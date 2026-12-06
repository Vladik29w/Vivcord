using ErrorOr;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Vivcord.Server.DbContext;
using Vivcord.Server.Models;
using Vivcord.Server.Services;
using Vivcord.Server.Services.MessagingServices;

namespace Vivcord.xUnit.MessagingTests
{
    public class MessageReactingServiceTests : IDisposable
    {
        private readonly SqliteConnection _connection;
        private readonly MainDbContext _db;
        private readonly IMessageReactingService _reactingService;

        public MessageReactingServiceTests()
        {
            _connection = new SqliteConnection("DataSource=:memory:");
            _connection.Open();

            var options = new DbContextOptionsBuilder<MainDbContext>()
                .UseSqlite(_connection)
                .Options;

            _db = new MainDbContext(options);
            _db.Database.EnsureCreated();

            _reactingService = new MessageReactingService(_db);
        }

        public void Dispose()
        {
            _db.Dispose();
            _connection.Dispose();
        }

        private async Task<AppUser> CreateUserAsync(string username)
        {
            var normalizedUsername = username.ToUpperInvariant();
            var user = new AppUser
            {
                Id = Guid.NewGuid(),
                UserName = username,
                NormalizedUserName = normalizedUsername,
                Email = $"{username}@test.com",
                NormalizedEmail = $"{normalizedUsername}@TEST.COM"
            };
            _db.Users.Add(user);
            await _db.SaveChangesAsync();
            return user;
        }

        private async Task<Message> CreateDirectMessageAsync(
            AppUser sender,
            AppUser recipient,
            string content = "Hello!",
            string? initialReaction = null)
        {
            var conversation = new Conversation
            {
                Type = ConversationType.Direct,
                DirectPairKey = ConversationCommandService.GenerateDirectPairKey(sender.Id, recipient.Id),
                Members =
                [
                    new ConversationMember { UserId = sender.Id, Role = RoleType.Member, Status = MemberStatus.Joined, JoinedAt = DateTimeOffset.UtcNow },
                    new ConversationMember { UserId = recipient.Id, Role = RoleType.Member, Status = MemberStatus.Joined, JoinedAt = DateTimeOffset.UtcNow }
                ]
            };

            _db.Conversations.Add(conversation);
            await _db.SaveChangesAsync();

            var message = new Message
            {
                ConversationId = conversation.Id,
                SenderId = sender.Id,
                Content = content,
                Reaction = initialReaction
            };

            _db.Messages.Add(message);
            await _db.SaveChangesAsync();

            return message;
        }

        [Theory]
        [InlineData("")]
        [InlineData("   ")]
        [InlineData(null)]
        [InlineData("👍👎")]
        [InlineData("ab")]
        public async Task ReactToMessage_WhenReactionIsInvalid_ReturnsValidationErrorAndDoesNotUpdateMessage(string? invalidReaction)
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var message = await CreateDirectMessageAsync(alice, bob, initialReaction: "🔥");

            // Act
            var result = await _reactingService.ReactToMessage(message.ConversationId, message.Id, invalidReaction!);

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.Validation, result.FirstError.Type);

            var storedMessage = await _db.Messages.AsNoTracking().FirstAsync(m => m.Id == message.Id);
            Assert.Equal("🔥", storedMessage.Reaction);
        }

        [Theory]
        [InlineData("👍")]
        [InlineData("❤️")]
        [InlineData("👨‍👩‍👧‍👦")]
        public async Task ReactToMessage_WhenValidSingleEmoji_UpdatesReactionInDatabase(string reaction)
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var message = await CreateDirectMessageAsync(alice, bob);

            // Act
            var result = await _reactingService.ReactToMessage(message.ConversationId, message.Id, reaction);

            // Assert
            Assert.False(result.IsError);
            Assert.Equal(Result.Success, result.Value);

            var storedMessage = await _db.Messages.AsNoTracking().FirstAsync(m => m.Id == message.Id);
            Assert.Equal(reaction, storedMessage.Reaction);
        }

        [Fact]
        public async Task ReactToMessage_WhenMessageAlreadyHasReaction_OverwritesExistingReaction()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var message = await CreateDirectMessageAsync(alice, bob, initialReaction: "👍");

            // Act
            var result = await _reactingService.ReactToMessage(message.ConversationId, message.Id, "😂");

            // Assert
            Assert.False(result.IsError);

            var storedMessage = await _db.Messages.AsNoTracking().FirstAsync(m => m.Id == message.Id);
            Assert.Equal("😂", storedMessage.Reaction);
        }

        [Fact]
        public async Task ReactToMessage_WhenMessageDoesNotExist_ReturnsNotFound()
        {
            // Act
            var result = await _reactingService.ReactToMessage(conversationId: 12345, messageId: 99999, "👍");

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.NotFound, result.FirstError.Type);
        }

        [Fact]
        public async Task ReactToMessage_WhenConversationIdDoesNotMatch_ReturnsNotFoundAndLeavesReactionUnchanged()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var charlie = await CreateUserAsync("charlie");

            var message = await CreateDirectMessageAsync(alice, bob, initialReaction: "👍");
            var otherMessage = await CreateDirectMessageAsync(alice, charlie);

            // Act
            var result = await _reactingService.ReactToMessage(otherMessage.ConversationId, message.Id, "❤️");

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.NotFound, result.FirstError.Type);

            var storedMessage = await _db.Messages.AsNoTracking().FirstAsync(m => m.Id == message.Id);
            Assert.Equal("👍", storedMessage.Reaction);
        }

        [Fact]
        public async Task RemoveReactionFromMessage_WhenMessageHasReaction_ClearsReactionInDatabase()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var message = await CreateDirectMessageAsync(alice, bob, initialReaction: "👍");

            // Act
            var result = await _reactingService.RemoveReactionFromMessage(message.ConversationId, message.Id);

            // Assert
            Assert.False(result.IsError);
            Assert.Equal(Result.Success, result.Value);

            var storedMessage = await _db.Messages.AsNoTracking().FirstAsync(m => m.Id == message.Id);
            Assert.Null(storedMessage.Reaction);
        }

        [Fact]
        public async Task RemoveReactionFromMessage_WhenMessageHasNoReaction_ReturnsSuccessAndKeepsNull()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var message = await CreateDirectMessageAsync(alice, bob, initialReaction: null);

            // Act
            var result = await _reactingService.RemoveReactionFromMessage(message.ConversationId, message.Id);

            // Assert
            Assert.False(result.IsError);

            var storedMessage = await _db.Messages.AsNoTracking().FirstAsync(m => m.Id == message.Id);
            Assert.Null(storedMessage.Reaction);
        }

        [Fact]
        public async Task RemoveReactionFromMessage_WhenMessageDoesNotExist_ReturnsNotFound()
        {
            // Act
            var result = await _reactingService.RemoveReactionFromMessage(conversationId: 12345, messageId: 99999);

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.NotFound, result.FirstError.Type);
        }

        [Fact]
        public async Task RemoveReactionFromMessage_WhenConversationIdDoesNotMatch_ReturnsNotFoundAndKeepsReaction()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var charlie = await CreateUserAsync("charlie");

            var message = await CreateDirectMessageAsync(alice, bob, initialReaction: "👍");
            var otherMessage = await CreateDirectMessageAsync(alice, charlie);

            // Act
            var result = await _reactingService.RemoveReactionFromMessage(otherMessage.ConversationId, message.Id);

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.NotFound, result.FirstError.Type);

            var storedMessage = await _db.Messages.AsNoTracking().FirstAsync(m => m.Id == message.Id);
            Assert.Equal("👍", storedMessage.Reaction);
        }
    }
}

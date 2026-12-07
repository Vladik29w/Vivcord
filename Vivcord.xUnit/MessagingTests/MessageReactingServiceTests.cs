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
            params (Guid UserId, string Reaction)[] initialReactions)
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

            return await AddMessageWithReactionsAsync(conversation.Id, sender.Id, content, initialReactions);
        }

        private async Task<Message> CreateGroupMessageAsync(
            AppUser sender,
            AppUser[] members,
            string content = "Hello group!",
            params (Guid UserId, string Reaction)[] initialReactions)
        {
            var conversation = new Conversation
            {
                Type = ConversationType.Group,
                Title = "Test Group",
                Members = members.Select(m => new ConversationMember
                {
                    UserId = m.Id,
                    Role = m.Id == sender.Id ? RoleType.Admin : RoleType.Member,
                    Status = MemberStatus.Joined,
                    JoinedAt = DateTimeOffset.UtcNow
                }).ToList()
            };

            _db.Conversations.Add(conversation);
            await _db.SaveChangesAsync();

            return await AddMessageWithReactionsAsync(conversation.Id, sender.Id, content, initialReactions);
        }

        private async Task<Message> AddMessageWithReactionsAsync(
            long conversationId,
            Guid senderId,
            string content,
            (Guid UserId, string Reaction)[] initialReactions)
        {
            var message = new Message
            {
                ConversationId = conversationId,
                SenderId = senderId,
                Content = content
            };

            _db.Messages.Add(message);
            await _db.SaveChangesAsync();

            foreach (var (userId, reaction) in initialReactions)
            {
                _db.MessageReactions.Add(new MessageReaction
                {
                    MessageId = message.Id,
                    UserId = userId,
                    Reaction = reaction,
                    CreatedAt = DateTimeOffset.UtcNow
                });
            }

            if (initialReactions.Length > 0)
            {
                await _db.SaveChangesAsync();
            }

            return message;
        }

        [Theory]
        [InlineData("")]
        [InlineData("   ")]
        [InlineData(null)]
        [InlineData("👍👎")]
        [InlineData("ab")]
        public async Task ReactToMessage_WhenReactionIsInvalid_ReturnsValidationErrorAndDoesNotUpdateReactions(string? invalidReaction)
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var message = await CreateDirectMessageAsync(alice, bob, initialReactions: (bob.Id, "🔥"));

            // Act
            var result = await _reactingService.ReactToMessage(message.ConversationId, message.Id, alice.Id, invalidReaction!);

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.Validation, result.FirstError.Type);

            var reactions = await _db.MessageReactions.AsNoTracking().Where(r => r.MessageId == message.Id).ToListAsync();
            Assert.Single(reactions);
            Assert.Equal("🔥", reactions[0].Reaction);
        }

        [Theory]
        [InlineData("👍")]
        [InlineData("❤️")]
        [InlineData("👨‍👩‍👧‍👦")]
        public async Task ReactToMessage_WhenValidSingleEmoji_SavesReactionWithUserId(string reaction)
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var message = await CreateDirectMessageAsync(alice, bob);

            // Act
            var result = await _reactingService.ReactToMessage(message.ConversationId, message.Id, bob.Id, reaction);

            // Assert
            Assert.False(result.IsError);
            Assert.Equal(Result.Success, result.Value);

            var storedReaction = await _db.MessageReactions.AsNoTracking()
                .SingleAsync(r => r.MessageId == message.Id && r.UserId == bob.Id);
            Assert.Equal(reaction, storedReaction.Reaction);
        }

        [Fact]
        public async Task ReactToMessage_InGroupChat_AllowsMultipleUsersToReactOnceEach()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var charlie = await CreateUserAsync("charlie");
            var message = await CreateGroupMessageAsync(alice, [alice, bob, charlie]);

            // Act
            var bobResult = await _reactingService.ReactToMessage(message.ConversationId, message.Id, bob.Id, "👍");
            var charlieResult = await _reactingService.ReactToMessage(message.ConversationId, message.Id, charlie.Id, "❤️");

            // Assert
            Assert.False(bobResult.IsError);
            Assert.False(charlieResult.IsError);

            var reactions = await _db.MessageReactions.AsNoTracking()
                .Where(r => r.MessageId == message.Id)
                .ToListAsync();

            Assert.Equal(2, reactions.Count);
            Assert.Contains(reactions, r => r.UserId == bob.Id && r.Reaction == "👍");
            Assert.Contains(reactions, r => r.UserId == charlie.Id && r.Reaction == "❤️");
        }

        [Fact]
        public async Task ReactToMessage_WhenUserAlreadyReacted_ReplacesOnlyOwnReactionAndKeepsOthers()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var charlie = await CreateUserAsync("charlie");
            var message = await CreateGroupMessageAsync(
                alice,
                [alice, bob, charlie],
                initialReactions: [(bob.Id, "👍"), (charlie.Id, "❤️")]);

            // Act
            var result = await _reactingService.ReactToMessage(message.ConversationId, message.Id, bob.Id, "😂");

            // Assert
            Assert.False(result.IsError);
            Assert.Equal(Result.Success, result.Value);

            var reactions = await _db.MessageReactions.AsNoTracking()
                .Where(r => r.MessageId == message.Id)
                .ToListAsync();

            Assert.Equal(2, reactions.Count);
            Assert.Contains(reactions, r => r.UserId == bob.Id && r.Reaction == "😂");
            Assert.Contains(reactions, r => r.UserId == charlie.Id && r.Reaction == "❤️");
        }

        [Fact]
        public async Task ReactToMessage_WhenUserIsNotActiveMember_ReturnsForbidden()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var outsider = await CreateUserAsync("outsider");
            var message = await CreateGroupMessageAsync(alice, [alice, bob]);

            // Act
            var result = await _reactingService.ReactToMessage(message.ConversationId, message.Id, outsider.Id, "👍");

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.Forbidden, result.FirstError.Type);
            Assert.Empty(await _db.MessageReactions.AsNoTracking().Where(r => r.MessageId == message.Id).ToListAsync());
        }

        [Fact]
        public async Task ReactToMessage_WhenMessageDoesNotExist_ReturnsNotFound()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");

            // Act
            var result = await _reactingService.ReactToMessage(conversationId: 12345, messageId: 99999, alice.Id, "👍");

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.NotFound, result.FirstError.Type);
        }

        [Fact]
        public async Task ReactToMessage_WhenConversationIdDoesNotMatch_ReturnsNotFoundAndLeavesReactionsUnchanged()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var charlie = await CreateUserAsync("charlie");

            var message = await CreateDirectMessageAsync(alice, bob, initialReactions: (bob.Id, "👍"));
            var otherMessage = await CreateDirectMessageAsync(alice, charlie);

            // Act
            var result = await _reactingService.ReactToMessage(otherMessage.ConversationId, message.Id, alice.Id, "❤️");

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.NotFound, result.FirstError.Type);

            var reactions = await _db.MessageReactions.AsNoTracking().Where(r => r.MessageId == message.Id).ToListAsync();
            Assert.Single(reactions);
            Assert.Equal("👍", reactions[0].Reaction);
        }

        [Fact]
        public async Task RemoveReactionFromMessage_WhenOwnerRemovesOwnReaction_DeletesOnlyOwnersReaction()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var charlie = await CreateUserAsync("charlie");
            var message = await CreateGroupMessageAsync(
                alice,
                [alice, bob, charlie],
                initialReactions: [(bob.Id, "👍"), (charlie.Id, "❤️")]);

            // Act
            var result = await _reactingService.RemoveReactionFromMessage(message.ConversationId, message.Id, bob.Id);

            // Assert
            Assert.False(result.IsError);
            Assert.Equal(Result.Success, result.Value);

            var remainingReactions = await _db.MessageReactions.AsNoTracking()
                .Where(r => r.MessageId == message.Id)
                .ToListAsync();

            Assert.Single(remainingReactions);
            Assert.Equal(charlie.Id, remainingReactions[0].UserId);
            Assert.Equal("❤️", remainingReactions[0].Reaction);
        }

        [Fact]
        public async Task RemoveReactionFromMessage_WhenDifferentUserTriesToRemoveReaction_ReturnsForbiddenAndKeepsReaction()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var charlie = await CreateUserAsync("charlie");
            var message = await CreateGroupMessageAsync(alice, [alice, bob, charlie], initialReactions: (bob.Id, "👍"));

            // Act
            var result = await _reactingService.RemoveReactionFromMessage(message.ConversationId, message.Id, charlie.Id);

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.Forbidden, result.FirstError.Type);

            var reactions = await _db.MessageReactions.AsNoTracking()
                .Where(r => r.MessageId == message.Id)
                .ToListAsync();

            Assert.Single(reactions);
            Assert.Equal(bob.Id, reactions[0].UserId);
            Assert.Equal("👍", reactions[0].Reaction);
        }

        [Fact]
        public async Task RemoveReactionFromMessage_WhenMessageHasNoReactions_ReturnsNotFound()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var message = await CreateDirectMessageAsync(alice, bob);

            // Act
            var result = await _reactingService.RemoveReactionFromMessage(message.ConversationId, message.Id, bob.Id);

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.NotFound, result.FirstError.Type);
        }

        [Fact]
        public async Task RemoveReactionFromMessage_WhenUserIsNotActiveMember_ReturnsForbidden()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var outsider = await CreateUserAsync("outsider");
            var message = await CreateGroupMessageAsync(alice, [alice, bob], initialReactions: (bob.Id, "👍"));

            // Act
            var result = await _reactingService.RemoveReactionFromMessage(message.ConversationId, message.Id, outsider.Id);

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.Forbidden, result.FirstError.Type);
        }

        [Fact]
        public async Task RemoveReactionFromMessage_WhenMessageDoesNotExist_ReturnsNotFound()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");

            // Act
            var result = await _reactingService.RemoveReactionFromMessage(conversationId: 12345, messageId: 99999, alice.Id);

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

            var message = await CreateDirectMessageAsync(alice, bob, initialReactions: (bob.Id, "👍"));
            var otherMessage = await CreateDirectMessageAsync(alice, charlie);

            // Act
            var result = await _reactingService.RemoveReactionFromMessage(otherMessage.ConversationId, message.Id, bob.Id);

            // Assert
            Assert.True(result.IsError);
            Assert.Equal(ErrorType.NotFound, result.FirstError.Type);

            var reactions = await _db.MessageReactions.AsNoTracking().Where(r => r.MessageId == message.Id).ToListAsync();
            Assert.Single(reactions);
            Assert.Equal("👍", reactions[0].Reaction);
        }

        [Fact]
        public async Task ReactToMessage_AfterRemovingOwnReaction_AllowsUserToReactAgain()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var message = await CreateDirectMessageAsync(alice, bob, initialReactions: (bob.Id, "👍"));

            // Act
            var removeResult = await _reactingService.RemoveReactionFromMessage(message.ConversationId, message.Id, bob.Id);
            var reactResult = await _reactingService.ReactToMessage(message.ConversationId, message.Id, bob.Id, "🔥");

            // Assert
            Assert.False(removeResult.IsError);
            Assert.False(reactResult.IsError);

            var storedReaction = await _db.MessageReactions.AsNoTracking()
                .SingleAsync(r => r.MessageId == message.Id && r.UserId == bob.Id);
            Assert.Equal("🔥", storedReaction.Reaction);
        }
    }
}

using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Vivcord.Server.DbContext;
using Vivcord.Server.Models;
using Vivcord.Server.Services;
using Vivcord.Server.Services.FriendCommandService;
using Vivcord.Server.Services.FriendQueryService;

namespace Vivcord.xUnit.FriendTests
{
    public class FriendQueryServiceTests : IDisposable
    {
        private readonly SqliteConnection _connection;
        private readonly MainDbContext _db;
        private readonly IConversationCommandService _commandService;
        private readonly IFriendCommandService _friendCommandService;
        private readonly IFriendQueryService _friendQueryService;

        public FriendQueryServiceTests()
        {
            _connection = new SqliteConnection("DataSource=:memory:");
            _connection.Open();

            var options = new DbContextOptionsBuilder<MainDbContext>()
                .UseSqlite(_connection)
                .Options;

            _db = new MainDbContext(options);
            _db.Database.EnsureCreated();

            _commandService = new ConversationCommandService(_db);
            _friendCommandService = new FriendCommandService(_db, _commandService);
            _friendQueryService = new FriendQueryService(_db, _commandService);
        }

        public void Dispose()
        {
            _db.Dispose();
            _connection.Dispose();
        }

        private async Task<AppUser> CreateUserAsync(string username, string displayName = "", string? profilePictureUrl = null)
        {
            var normalizedUsername = username.ToUpperInvariant();
            var user = new AppUser
            {
                Id = Guid.NewGuid(),
                UserName = username,
                NormalizedUserName = normalizedUsername,
                Email = $"{username}@test.com",
                NormalizedEmail = $"{normalizedUsername}@TEST.COM",
                DisplayName = displayName,
                ProfilePictureUrl = profilePictureUrl
            };

            _db.Users.Add(user);
            await _db.SaveChangesAsync();
            return user;
        }

        [Fact]
        public async Task GetFriendList_WhenOnlyPending_ReturnsEmpty()
        {
            // Arrange
            var sender = await CreateUserAsync("alice");
            var target = await CreateUserAsync("bob");
            await _friendCommandService.SendFriendRequestAsync(sender.Id, "bob");

            // Act: sender checks friends
            var senderFriends = await _friendQueryService.GetFriendListAsync(sender.Id);
            // Act: target checks friends
            var targetFriends = await _friendQueryService.GetFriendListAsync(target.Id);

            // Assert: neither sees each other as friends yet!
            Assert.False(senderFriends.IsError);
            Assert.Empty(senderFriends.Value);

            Assert.False(targetFriends.IsError);
            Assert.Empty(targetFriends.Value);
        }

        [Fact]
        public async Task GetIncomingAndOutgoingRequests_WorkCorrectly()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var charlie = await CreateUserAsync("charlie");

            // Alice requests Bob
            await _friendCommandService.SendFriendRequestAsync(alice.Id, "bob");
            // Charlie requests Alice
            await _friendCommandService.SendFriendRequestAsync(charlie.Id, "alice");

            // Act
            var aliceIncoming = await _friendQueryService.GetIncomingRequestsAsync(alice.Id);
            var aliceOutgoing = await _friendQueryService.GetOutgoingRequestsAsync(alice.Id);

            // Assert
            Assert.False(aliceIncoming.IsError);
            Assert.Single(aliceIncoming.Value);
            Assert.Equal("charlie", aliceIncoming.Value[0].UserName);

            Assert.False(aliceOutgoing.IsError);
            Assert.Single(aliceOutgoing.Value);
            Assert.Equal("bob", aliceOutgoing.Value[0].UserName);
        }

        [Fact]
        public async Task GetFriendIdsAsync_ReturnsOnlyJoinedFriendGuids()
        {
            // Arrange
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var charlie = await CreateUserAsync("charlie");

            // Alice and Bob are friends (accepted)
            var req1 = await _friendCommandService.SendFriendRequestAsync(alice.Id, "bob");
            await _friendCommandService.AcceptFriendRequestAsync(bob.Id, req1.Value.Id);

            // Alice and Charlie: pending
            await _friendCommandService.SendFriendRequestAsync(alice.Id, "charlie");

            // Act
            var friendIds = await _friendQueryService.GetFriendIdsAsync(alice.Id);

            // Assert: only Bob
            Assert.Single(friendIds);
            Assert.Equal(bob.Id, friendIds[0]);
        }
    }
}

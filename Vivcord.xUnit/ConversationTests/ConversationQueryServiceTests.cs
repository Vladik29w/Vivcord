using ErrorOr;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage.ValueConversion;
using Vivcord.Server.DbContext;
using Vivcord.Server.Models;
using Vivcord.Server.Services;

namespace Vivcord.xUnit.ConversationTests
{
    public class ConversationQueryServiceTests : IDisposable
    {
        private sealed class SqliteMainDbContext(DbContextOptions<MainDbContext> options) : MainDbContext(options)
        {
            protected override void OnModelCreating(ModelBuilder builder)
            {
                base.OnModelCreating(builder);

                var converter = new DateTimeOffsetToBinaryConverter();
                foreach (var entityType in builder.Model.GetEntityTypes())
                {
                    foreach (var property in entityType.GetProperties())
                    {
                        if (property.ClrType == typeof(DateTimeOffset) || property.ClrType == typeof(DateTimeOffset?))
                        {
                            property.SetValueConverter(converter);
                        }
                    }
                }
            }
        }

        private readonly SqliteConnection _connection;
        private readonly MainDbContext _db;
        private readonly IConversationQueryService _queryService;

        public ConversationQueryServiceTests()
        {
            _connection = new SqliteConnection("DataSource=:memory:");
            _connection.Open();

            var options = new DbContextOptionsBuilder<MainDbContext>()
                .UseSqlite(_connection)
                .Options;

            _db = new SqliteMainDbContext(options);
            _db.Database.EnsureCreated();

            _queryService = new ConversationQueryService(_db);
        }

        public void Dispose()
        {
            _db.Dispose();
            _connection.Dispose();
        }

        private async Task<AppUser> CreateUserAsync(
            string username,
            string displayName = "",
            string? profilePictureUrl = null)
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

        private async Task<Conversation> CreateConversationAsync(
            ConversationType type,
            string? title = null,
            string? avatarUrl = null,
            string? directPairKey = null,
            DateTimeOffset? createdAt = null,
            DateTimeOffset? lastMessageAt = null,
            params ConversationMember[] members)
        {
            var conversation = new Conversation
            {
                Type = type,
                Title = title,
                AvatarUrl = avatarUrl,
                DirectPairKey = directPairKey,
                CreatedAt = createdAt ?? DateTimeOffset.UtcNow,
                LastMessageAt = lastMessageAt,
                Members = members.ToList()
            };

            _db.Conversations.Add(conversation);
            await _db.SaveChangesAsync();
            return conversation;
        }

        private async Task<Conversation> CreateDirectConversationAsync(
            AppUser user1,
            AppUser user2,
            MemberStatus user1Status = MemberStatus.Joined,
            MemberStatus user2Status = MemberStatus.Joined,
            DateTimeOffset? createdAt = null,
            DateTimeOffset? lastMessageAt = null)
        {
            return await CreateConversationAsync(
                ConversationType.Direct,
                directPairKey: ConversationCommandService.GenerateDirectPairKey(user1.Id, user2.Id),
                createdAt: createdAt,
                lastMessageAt: lastMessageAt,
                members:
                [
                    new ConversationMember
                    {
                        UserId = user1.Id,
                        Role = RoleType.Member,
                        Status = user1Status,
                        JoinedAt = user1Status == MemberStatus.Joined ? DateTimeOffset.UtcNow : null
                    },
                    new ConversationMember
                    {
                        UserId = user2.Id,
                        Role = RoleType.Member,
                        Status = user2Status,
                        InvitedById = user1.Id,
                        JoinedAt = user2Status == MemberStatus.Joined ? DateTimeOffset.UtcNow : null
                    }
                ]);
        }

        #region IsActiveMemberAsync

        [Theory]
        [InlineData(MemberStatus.Joined, true)]
        [InlineData(MemberStatus.Pending, false)]
        [InlineData(MemberStatus.Left, false)]
        public async Task IsActiveMemberAsync_ReturnsExpectedResultForMemberStatus(MemberStatus status, bool expected)
        {
            var owner = await CreateUserAsync("owner");
            var guest = await CreateUserAsync("guest");
            var group = await CreateConversationAsync(
                ConversationType.Group,
                title: "Test Group",
                members:
                [
                    new ConversationMember { UserId = owner.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = guest.Id, Role = RoleType.Member, Status = status }
                ]);
            _db.ChangeTracker.Clear();

            var result = await _queryService.IsActiveMemberAsync(guest.Id, group.Id);

            Assert.Equal(expected, result);
        }

        [Fact]
        public async Task IsActiveMemberAsync_WhenDirectHasPendingMember_ReturnsTrueForJoinedAndFalseForPending()
        {
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var direct = await CreateDirectConversationAsync(alice, bob, MemberStatus.Joined, MemberStatus.Pending);
            _db.ChangeTracker.Clear();

            Assert.True(await _queryService.IsActiveMemberAsync(alice.Id, direct.Id));
            Assert.False(await _queryService.IsActiveMemberAsync(bob.Id, direct.Id));
        }

        [Fact]
        public async Task IsActiveMemberAsync_WhenNonMemberOrMissingConversation_ReturnsFalse()
        {
            var owner = await CreateUserAsync("owner");
            var outsider = await CreateUserAsync("outsider");
            var group = await CreateConversationAsync(
                ConversationType.Group,
                title: "Test Group",
                members: [new ConversationMember { UserId = owner.Id, Role = RoleType.Admin, Status = MemberStatus.Joined }]);
            _db.ChangeTracker.Clear();

            Assert.False(await _queryService.IsActiveMemberAsync(outsider.Id, group.Id));
            Assert.False(await _queryService.IsActiveMemberAsync(owner.Id, long.MaxValue));
        }

        #endregion

        #region CanSendMessageAsync

        [Fact]
        public async Task CanSendMessageAsync_Direct_WhenBothJoined_ReturnsTrueForBoth()
        {
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var direct = await CreateDirectConversationAsync(alice, bob, MemberStatus.Joined, MemberStatus.Joined);
            _db.ChangeTracker.Clear();

            Assert.True(await _queryService.CanSendMessageAsync(alice.Id, direct.Id));
            Assert.True(await _queryService.CanSendMessageAsync(bob.Id, direct.Id));
            Assert.Empty(_db.ChangeTracker.Entries());
        }

        [Theory]
        [InlineData(MemberStatus.Joined, MemberStatus.Pending)]
        [InlineData(MemberStatus.Joined, MemberStatus.Left)]
        [InlineData(MemberStatus.Left, MemberStatus.Left)]
        public async Task CanSendMessageAsync_Direct_WhenNotBothJoined_ReturnsFalseForBoth(
            MemberStatus aliceStatus,
            MemberStatus bobStatus)
        {
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var direct = await CreateDirectConversationAsync(alice, bob, aliceStatus, bobStatus);
            _db.ChangeTracker.Clear();

            Assert.False(await _queryService.CanSendMessageAsync(alice.Id, direct.Id));
            Assert.False(await _queryService.CanSendMessageAsync(bob.Id, direct.Id));
        }

        [Theory]
        [InlineData(1)]
        [InlineData(3)]
        public async Task CanSendMessageAsync_Direct_WithInvalidMemberCount_ReturnsFalse(int memberCount)
        {
            var alice = await CreateUserAsync("alice");
            var bob = await CreateUserAsync("bob");
            var third = await CreateUserAsync("third");

            ConversationMember[] members = memberCount == 1
                ? [new ConversationMember { UserId = alice.Id, Status = MemberStatus.Joined }]
                : [
                    new ConversationMember { UserId = alice.Id, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = bob.Id, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = third.Id, Status = MemberStatus.Joined }
                ];

            var direct = await CreateConversationAsync(
                ConversationType.Direct,
                directPairKey: ConversationCommandService.GenerateDirectPairKey(alice.Id, bob.Id),
                members: members);
            _db.ChangeTracker.Clear();

            Assert.False(await _queryService.CanSendMessageAsync(alice.Id, direct.Id));
        }

        [Theory]
        [InlineData(MemberStatus.Joined, true)]
        [InlineData(MemberStatus.Pending, false)]
        [InlineData(MemberStatus.Left, false)]
        public async Task CanSendMessageAsync_Group_ChecksOnlyCallerJoinedStatus(MemberStatus callerStatus, bool expected)
        {
            var owner = await CreateUserAsync("owner");
            var caller = await CreateUserAsync("caller");
            var leftUser = await CreateUserAsync("leftUser");
            var group = await CreateConversationAsync(
                ConversationType.Group,
                title: "Developers",
                members:
                [
                    new ConversationMember { UserId = owner.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = caller.Id, Role = RoleType.Member, Status = callerStatus },
                    new ConversationMember { UserId = leftUser.Id, Role = RoleType.Member, Status = MemberStatus.Left }
                ]);
            _db.ChangeTracker.Clear();

            Assert.Equal(expected, await _queryService.CanSendMessageAsync(caller.Id, group.Id));
            Assert.True(await _queryService.CanSendMessageAsync(owner.Id, group.Id));
            Assert.False(await _queryService.CanSendMessageAsync(Guid.NewGuid(), group.Id));
            Assert.False(await _queryService.CanSendMessageAsync(owner.Id, long.MaxValue));
            Assert.Empty(_db.ChangeTracker.Entries());
        }

        #endregion

        #region GetConversationAsync

        [Fact]
        public async Task GetConversationAsync_WhenActiveGroupMember_ReturnsMappedDtoWithoutTracking()
        {
            var owner = await CreateUserAsync("owner", "Owner Display", "https://cdn.example.com/owner.png");
            var guest = await CreateUserAsync("guest", "", null);
            var createdAt = new DateTimeOffset(2026, 1, 10, 12, 0, 0, TimeSpan.Zero);
            var lastMessageAt = createdAt.AddHours(2);

            var group = await CreateConversationAsync(
                ConversationType.Group,
                title: "Backend Team",
                avatarUrl: "https://cdn.example.com/group.png",
                createdAt: createdAt,
                lastMessageAt: lastMessageAt,
                members:
                [
                    new ConversationMember { UserId = owner.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = guest.Id, Role = RoleType.Member, Status = MemberStatus.Pending, InvitedById = owner.Id }
                ]);
            _db.ChangeTracker.Clear();

            var result = await _queryService.GetConversationAsync(owner.Id, group.Id);

            Assert.False(result.IsError);
            var dto = result.Value;
            Assert.Equal(group.Id, dto.Id);
            Assert.Equal("Group", dto.Type);
            Assert.Equal("Backend Team", dto.Title);
            Assert.Equal("https://cdn.example.com/group.png", dto.AvatarUrl);
            Assert.Equal(createdAt, dto.CreatedAt);
            Assert.Equal(lastMessageAt, dto.LastMessageAt);
            Assert.Equal(2, dto.Members.Count);

            var ownerDto = Assert.Single(dto.Members, m => m.UserId == owner.Id);
            Assert.Equal("owner", ownerDto.UserName);
            Assert.Equal("Owner Display", ownerDto.DisplayName);
            Assert.Equal("https://cdn.example.com/owner.png", ownerDto.ProfilePictureUrl);
            Assert.Equal("Admin", ownerDto.Role);
            Assert.Equal("Joined", ownerDto.Status);
            Assert.Null(ownerDto.InvitedById);

            var guestDto = Assert.Single(dto.Members, m => m.UserId == guest.Id);
            Assert.Equal("guest", guestDto.UserName);
            Assert.Equal("guest", guestDto.DisplayName); // falls back to UserName when blank
            Assert.Null(guestDto.ProfilePictureUrl);
            Assert.Equal("Member", guestDto.Role);
            Assert.Equal("Pending", guestDto.Status);
            Assert.Equal(owner.Id, guestDto.InvitedById);

            Assert.Empty(_db.ChangeTracker.Entries());
        }

        [Fact]
        public async Task GetConversationAsync_WhenActiveDirectMember_ReturnsMappedDirectDto()
        {
            var alice = await CreateUserAsync("alice", "Alice");
            var bob = await CreateUserAsync("bob", "Bob");
            var direct = await CreateDirectConversationAsync(alice, bob, MemberStatus.Joined, MemberStatus.Pending);
            _db.ChangeTracker.Clear();

            var result = await _queryService.GetConversationAsync(alice.Id, direct.Id);

            Assert.False(result.IsError);
            Assert.Equal(direct.Id, result.Value.Id);
            Assert.Equal("Direct", result.Value.Type);
            Assert.Equal(2, result.Value.Members.Count);
        }

        [Theory]
        [InlineData(MemberStatus.Pending)]
        [InlineData(MemberStatus.Left)]
        public async Task GetConversationAsync_WhenInactiveMember_ReturnsNotFound(MemberStatus status)
        {
            var owner = await CreateUserAsync("owner");
            var user = await CreateUserAsync("user");
            var group = await CreateConversationAsync(
                ConversationType.Group,
                title: "Private Group",
                members:
                [
                    new ConversationMember { UserId = owner.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = user.Id, Role = RoleType.Member, Status = status }
                ]);
            _db.ChangeTracker.Clear();

            var result = await _queryService.GetConversationAsync(user.Id, group.Id);

            Assert.True(result.IsError);
            Assert.Equal(ErrorType.NotFound, result.FirstError.Type);
            Assert.Equal("Conversation.NotFound", result.FirstError.Code);
        }

        [Fact]
        public async Task GetConversationAsync_WhenNonMemberOrMissing_ReturnsNotFound()
        {
            var owner = await CreateUserAsync("owner");
            var outsider = await CreateUserAsync("outsider");
            var group = await CreateConversationAsync(
                ConversationType.Group,
                title: "Private Group",
                members: [new ConversationMember { UserId = owner.Id, Role = RoleType.Admin, Status = MemberStatus.Joined }]);
            _db.ChangeTracker.Clear();

            var outsiderResult = await _queryService.GetConversationAsync(outsider.Id, group.Id);
            var missingResult = await _queryService.GetConversationAsync(owner.Id, long.MaxValue);

            Assert.True(outsiderResult.IsError);
            Assert.Equal(ErrorType.NotFound, outsiderResult.FirstError.Type);
            Assert.Equal("Conversation.NotFound", outsiderResult.FirstError.Code);

            Assert.True(missingResult.IsError);
            Assert.Equal(ErrorType.NotFound, missingResult.FirstError.Type);
            Assert.Equal("Conversation.NotFound", missingResult.FirstError.Code);
        }

        #endregion

        #region GetUserConversationsAsync

        [Fact]
        public async Task GetUserConversationsAsync_ReturnsOnlyJoinedConversationsWithoutTracking()
        {
            var user = await CreateUserAsync("user", "Main User");
            var peer1 = await CreateUserAsync("peer1");
            var peer2 = await CreateUserAsync("peer2");
            var peer3 = await CreateUserAsync("peer3");

            var joinedDirect = await CreateDirectConversationAsync(user, peer1, MemberStatus.Joined, MemberStatus.Pending);
            var joinedGroup = await CreateConversationAsync(
                ConversationType.Group,
                title: "Joined Group",
                members: [new ConversationMember { UserId = user.Id, Role = RoleType.Admin, Status = MemberStatus.Joined }]);

            // Excluded conversations
            await CreateDirectConversationAsync(peer2, user, MemberStatus.Joined, MemberStatus.Pending); // user is Pending
            await CreateConversationAsync(
                ConversationType.Group,
                title: "Pending Group",
                members:
                [
                    new ConversationMember { UserId = peer2.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = user.Id, Role = RoleType.Member, Status = MemberStatus.Pending }
                ]);
            await CreateConversationAsync(
                ConversationType.Group,
                title: "Left Group",
                members:
                [
                    new ConversationMember { UserId = peer2.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = user.Id, Role = RoleType.Member, Status = MemberStatus.Left }
                ]);
            await CreateDirectConversationAsync(peer2, peer3, MemberStatus.Joined, MemberStatus.Joined); // unrelated
            _db.ChangeTracker.Clear();

            var result = await _queryService.GetUserConversationsAsync(user.Id);

            Assert.False(result.IsError);
            Assert.Equal(2, result.Value.Count);
            Assert.Contains(result.Value, c => c.Id == joinedDirect.Id && c.Type == "Direct");
            Assert.Contains(result.Value, c => c.Id == joinedGroup.Id && c.Type == "Group");
            Assert.All(result.Value, c => Assert.NotEmpty(c.Members));
            Assert.Empty(_db.ChangeTracker.Entries());
        }

        [Fact]
        public async Task GetUserConversationsAsync_FiltersByType()
        {
            var user = await CreateUserAsync("user");
            var peer = await CreateUserAsync("peer");

            var direct = await CreateDirectConversationAsync(user, peer, MemberStatus.Joined, MemberStatus.Joined);
            var group = await CreateConversationAsync(
                ConversationType.Group,
                title: "Group",
                members: [new ConversationMember { UserId = user.Id, Role = RoleType.Admin, Status = MemberStatus.Joined }]);
            _db.ChangeTracker.Clear();

            var directOnly = await _queryService.GetUserConversationsAsync(user.Id, ConversationType.Direct);
            var groupOnly = await _queryService.GetUserConversationsAsync(user.Id, ConversationType.Group);

            Assert.False(directOnly.IsError);
            Assert.Equal(direct.Id, Assert.Single(directOnly.Value).Id);

            Assert.False(groupOnly.IsError);
            Assert.Equal(group.Id, Assert.Single(groupOnly.Value).Id);
        }

        [Fact]
        public async Task GetUserConversationsAsync_OrdersByLastMessageAtOrCreatedAtDescending()
        {
            var user = await CreateUserAsync("user");
            var baseTime = new DateTimeOffset(2026, 1, 1, 10, 0, 0, TimeSpan.Zero);

            // Oldest CreatedAt, no messages -> should be 3rd
            var oldestNoMsg = await CreateConversationAsync(
                ConversationType.Group,
                title: "Oldest No Msg",
                createdAt: baseTime,
                lastMessageAt: null,
                members: [new ConversationMember { UserId = user.Id, Role = RoleType.Admin, Status = MemberStatus.Joined }]);

            // Newer CreatedAt, no messages -> should be 2nd
            var newerNoMsg = await CreateConversationAsync(
                ConversationType.Group,
                title: "Newer No Msg",
                createdAt: baseTime.AddMinutes(10),
                lastMessageAt: null,
                members: [new ConversationMember { UserId = user.Id, Role = RoleType.Admin, Status = MemberStatus.Joined }]);

            // Earliest CreatedAt, but latest LastMessageAt -> should be 1st
            var oldWithRecentMsg = await CreateConversationAsync(
                ConversationType.Group,
                title: "Old With Recent Msg",
                createdAt: baseTime.AddMinutes(-30),
                lastMessageAt: baseTime.AddMinutes(30),
                members: [new ConversationMember { UserId = user.Id, Role = RoleType.Admin, Status = MemberStatus.Joined }]);

            _db.ChangeTracker.Clear();

            var result = await _queryService.GetUserConversationsAsync(user.Id);

            Assert.False(result.IsError);
            Assert.Equal([oldWithRecentMsg.Id, newerNoMsg.Id, oldestNoMsg.Id], result.Value.Select(c => c.Id).ToArray());
        }

        [Fact]
        public async Task GetUserConversationsAsync_WhenNoJoinedConversations_ReturnsEmptyList()
        {
            var user = await CreateUserAsync("user");

            var result = await _queryService.GetUserConversationsAsync(user.Id);

            Assert.False(result.IsError);
            Assert.Empty(result.Value);
        }

        #endregion

        #region GetUserConversationIdsAsync

        [Fact]
        public async Task GetUserConversationIdsAsync_ReturnsOnlyJoinedConversationIds()
        {
            var user = await CreateUserAsync("user");
            var peer1 = await CreateUserAsync("peer1");
            var peer2 = await CreateUserAsync("peer2");

            var joinedDirect = await CreateDirectConversationAsync(user, peer1, MemberStatus.Joined, MemberStatus.Joined);
            var joinedGroup = await CreateConversationAsync(
                ConversationType.Group,
                title: "Joined",
                members: [new ConversationMember { UserId = user.Id, Role = RoleType.Admin, Status = MemberStatus.Joined }]);

            // Excluded: Pending, Left, non-member
            await CreateDirectConversationAsync(peer2, user, MemberStatus.Joined, MemberStatus.Pending);
            await CreateConversationAsync(
                ConversationType.Group,
                title: "Left",
                members:
                [
                    new ConversationMember { UserId = peer1.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = user.Id, Role = RoleType.Member, Status = MemberStatus.Left }
                ]);
            await CreateConversationAsync(
                ConversationType.Group,
                title: "Unrelated",
                members: [new ConversationMember { UserId = peer1.Id, Role = RoleType.Admin, Status = MemberStatus.Joined }]);

            _db.ChangeTracker.Clear();

            var ids = await _queryService.GetUserConversationIdsAsync(user.Id);

            Assert.Equal(2, ids.Count);
            Assert.Contains(joinedDirect.Id, ids);
            Assert.Contains(joinedGroup.Id, ids);
            Assert.Empty(_db.ChangeTracker.Entries());
        }

        [Fact]
        public async Task GetUserConversationIdsAsync_WhenUserHasNone_ReturnsEmptyList()
        {
            var user = await CreateUserAsync("user");

            var ids = await _queryService.GetUserConversationIdsAsync(user.Id);

            Assert.Empty(ids);
        }

        #endregion

        #region GetPendingConversationsAsync

        [Fact]
        public async Task GetPendingConversationsAsync_ReturnsOnlyConversationsWhereCallerIsPending()
        {
            var user = await CreateUserAsync("user");
            var alice = await CreateUserAsync("alice", "Alice Display", "https://cdn.example.com/alice.png");
            var bob = await CreateUserAsync("bob");

            var pendingDirect = await CreateDirectConversationAsync(alice, user, MemberStatus.Joined, MemberStatus.Pending);
            var pendingGroup = await CreateConversationAsync(
                ConversationType.Group,
                title: "Invite Group",
                members:
                [
                    new ConversationMember { UserId = bob.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = user.Id, Role = RoleType.Member, Status = MemberStatus.Pending, InvitedById = bob.Id }
                ]);

            // Excluded: user is Joined (even though someone else is Pending), user is Left, or user is not a member
            await CreateDirectConversationAsync(user, bob, MemberStatus.Joined, MemberStatus.Pending);
            await CreateConversationAsync(
                ConversationType.Group,
                title: "Left Group",
                members:
                [
                    new ConversationMember { UserId = alice.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = user.Id, Role = RoleType.Member, Status = MemberStatus.Left }
                ]);
            await CreateConversationAsync(
                ConversationType.Group,
                title: "Other Group",
                members: [new ConversationMember { UserId = alice.Id, Role = RoleType.Admin, Status = MemberStatus.Joined }]);

            _db.ChangeTracker.Clear();

            var result = await _queryService.GetPendingConversationsAsync(user.Id);

            Assert.False(result.IsError);
            Assert.Equal(2, result.Value.Count);

            var directDto = Assert.Single(result.Value, c => c.Id == pendingDirect.Id);
            Assert.Equal("Direct", directDto.Type);
            var aliceMember = Assert.Single(directDto.Members, m => m.UserId == alice.Id);
            Assert.Equal("Alice Display", aliceMember.DisplayName);
            Assert.Equal("https://cdn.example.com/alice.png", aliceMember.ProfilePictureUrl);

            var groupDto = Assert.Single(result.Value, c => c.Id == pendingGroup.Id);
            Assert.Equal("Group", groupDto.Type);
            Assert.Equal("Invite Group", groupDto.Title);
            var userMember = Assert.Single(groupDto.Members, m => m.UserId == user.Id);
            Assert.Equal("Pending", userMember.Status);
            Assert.Equal(bob.Id, userMember.InvitedById);

            Assert.Empty(_db.ChangeTracker.Entries());
        }

        [Fact]
        public async Task GetPendingConversationsAsync_FiltersByType()
        {
            var user = await CreateUserAsync("user");
            var inviter = await CreateUserAsync("inviter");

            var pendingDirect = await CreateDirectConversationAsync(inviter, user, MemberStatus.Joined, MemberStatus.Pending);
            var pendingGroup = await CreateConversationAsync(
                ConversationType.Group,
                title: "Invite Group",
                members:
                [
                    new ConversationMember { UserId = inviter.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = user.Id, Role = RoleType.Member, Status = MemberStatus.Pending, InvitedById = inviter.Id }
                ]);
            _db.ChangeTracker.Clear();

            var directOnly = await _queryService.GetPendingConversationsAsync(user.Id, ConversationType.Direct);
            var groupOnly = await _queryService.GetPendingConversationsAsync(user.Id, ConversationType.Group);

            Assert.False(directOnly.IsError);
            Assert.Equal(pendingDirect.Id, Assert.Single(directOnly.Value).Id);

            Assert.False(groupOnly.IsError);
            Assert.Equal(pendingGroup.Id, Assert.Single(groupOnly.Value).Id);
        }

        [Fact]
        public async Task GetPendingConversationsAsync_OrdersByCreatedAtDescending()
        {
            var user = await CreateUserAsync("user");
            var inviter = await CreateUserAsync("inviter");
            var baseTime = new DateTimeOffset(2026, 2, 1, 8, 0, 0, TimeSpan.Zero);

            var older = await CreateConversationAsync(
                ConversationType.Group,
                title: "Older Invite",
                createdAt: baseTime,
                lastMessageAt: baseTime.AddHours(5),
                members:
                [
                    new ConversationMember { UserId = inviter.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = user.Id, Role = RoleType.Member, Status = MemberStatus.Pending, InvitedById = inviter.Id }
                ]);

            var newer = await CreateConversationAsync(
                ConversationType.Group,
                title: "Newer Invite",
                createdAt: baseTime.AddHours(1),
                lastMessageAt: null,
                members:
                [
                    new ConversationMember { UserId = inviter.Id, Role = RoleType.Admin, Status = MemberStatus.Joined },
                    new ConversationMember { UserId = user.Id, Role = RoleType.Member, Status = MemberStatus.Pending, InvitedById = inviter.Id }
                ]);

            _db.ChangeTracker.Clear();

            var result = await _queryService.GetPendingConversationsAsync(user.Id);

            Assert.False(result.IsError);
            Assert.Equal([newer.Id, older.Id], result.Value.Select(c => c.Id).ToArray());
        }

        [Fact]
        public async Task GetPendingConversationsAsync_WhenNoPendingConversations_ReturnsEmptyList()
        {
            var user = await CreateUserAsync("user");

            var result = await _queryService.GetPendingConversationsAsync(user.Id);

            Assert.False(result.IsError);
            Assert.Empty(result.Value);
        }

        #endregion
    }
}

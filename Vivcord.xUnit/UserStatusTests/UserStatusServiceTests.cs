using Vivcord.Server.Services;

namespace Vivcord.xUnit.UserStatusTests
{
    public class UserStatusServiceTests
    {
        private readonly UserStatusService _service = new();

        [Fact]
        public void IsUserActive_WhenUserNeverConnected_ReturnsFalse()
        {
            // Arrange
            var userId = Guid.NewGuid();

            // Act
            var isActive = _service.IsUserActive(userId);

            // Assert
            Assert.False(isActive);
        }

        [Fact]
        public void UserConnect_FirstConnection_ReturnsTrueAndMarksUserActive()
        {
            // Arrange
            var userId = Guid.NewGuid();

            // Act
            var isFirstConnection = _service.UserConnect(userId, "conn-1");

            // Assert
            Assert.True(isFirstConnection);
            Assert.True(_service.IsUserActive(userId));
        }

        [Fact]
        public void UserConnect_SecondDistinctConnection_ReturnsFalseAndKeepsUserActive()
        {
            // Arrange
            var userId = Guid.NewGuid();
            _service.UserConnect(userId, "conn-1");

            // Act
            var isFirstConnection = _service.UserConnect(userId, "conn-2");

            // Assert
            Assert.False(isFirstConnection);
            Assert.True(_service.IsUserActive(userId));
        }

        [Fact]
        public void UserConnect_SameConnectionIdRepeatedWhenOnlyConnection_ReturnsTrueAndKeepsUserActive()
        {
            // Arrange
            var userId = Guid.NewGuid();
            _service.UserConnect(userId, "conn-1");

            // Act
            var result = _service.UserConnect(userId, "conn-1");

            // Assert
            Assert.True(result);
            Assert.True(_service.IsUserActive(userId));
        }

        [Fact]
        public void UserConnect_SameConnectionIdRepeatedWithMultipleConnections_ReturnsFalse()
        {
            // Arrange
            var userId = Guid.NewGuid();
            _service.UserConnect(userId, "conn-1");
            _service.UserConnect(userId, "conn-2");

            // Act
            var result = _service.UserConnect(userId, "conn-1");

            // Assert
            Assert.False(result);
            Assert.True(_service.IsUserActive(userId));
        }

        [Fact]
        public void UserDisconnect_WhenUserNeverConnected_ReturnsFalse()
        {
            // Arrange
            var userId = Guid.NewGuid();

            // Act
            var isLastConnection = _service.UserDisconnect(userId, "conn-1");

            // Assert
            Assert.False(isLastConnection);
            Assert.False(_service.IsUserActive(userId));
        }

        [Fact]
        public void UserDisconnect_UnknownConnectionIdWhileUserHasActiveConnection_ReturnsFalseAndKeepsUserActive()
        {
            // Arrange
            var userId = Guid.NewGuid();
            _service.UserConnect(userId, "conn-1");

            // Act
            var isLastConnection = _service.UserDisconnect(userId, "unknown-conn");

            // Assert
            Assert.False(isLastConnection);
            Assert.True(_service.IsUserActive(userId));
        }

        [Fact]
        public void UserDisconnect_OneOfMultipleConnections_ReturnsFalseAndKeepsUserActive()
        {
            // Arrange
            var userId = Guid.NewGuid();
            _service.UserConnect(userId, "conn-1");
            _service.UserConnect(userId, "conn-2");

            // Act
            var isLastConnection = _service.UserDisconnect(userId, "conn-1");

            // Assert
            Assert.False(isLastConnection);
            Assert.True(_service.IsUserActive(userId));
        }

        [Fact]
        public void UserDisconnect_LastConnection_ReturnsTrueAndMarksUserInactive()
        {
            // Arrange
            var userId = Guid.NewGuid();
            _service.UserConnect(userId, "conn-1");

            // Act
            var isLastConnection = _service.UserDisconnect(userId, "conn-1");

            // Assert
            Assert.True(isLastConnection);
            Assert.False(_service.IsUserActive(userId));
        }

        [Fact]
        public void UserDisconnect_AllConnectionsSequentially_ReturnsTrueOnlyOnFinalDisconnect()
        {
            // Arrange
            var userId = Guid.NewGuid();
            _service.UserConnect(userId, "conn-1");
            _service.UserConnect(userId, "conn-2");
            _service.UserConnect(userId, "conn-3");

            // Act & Assert
            Assert.False(_service.UserDisconnect(userId, "conn-1"));
            Assert.True(_service.IsUserActive(userId));

            Assert.False(_service.UserDisconnect(userId, "conn-2"));
            Assert.True(_service.IsUserActive(userId));

            Assert.True(_service.UserDisconnect(userId, "conn-3"));
            Assert.False(_service.IsUserActive(userId));
        }

        [Fact]
        public void UserDisconnect_SameConnectionTwice_SecondCallReturnsFalse()
        {
            // Arrange
            var userId = Guid.NewGuid();
            _service.UserConnect(userId, "conn-1");
            var firstDisconnect = _service.UserDisconnect(userId, "conn-1");

            // Act
            var secondDisconnect = _service.UserDisconnect(userId, "conn-1");

            // Assert
            Assert.True(firstDisconnect);
            Assert.False(secondDisconnect);
            Assert.False(_service.IsUserActive(userId));
        }

        [Fact]
        public void UserConnect_AfterFullDisconnect_ReturnsTrueAgainAndMarksUserActive()
        {
            // Arrange
            var userId = Guid.NewGuid();
            _service.UserConnect(userId, "conn-1");
            _service.UserDisconnect(userId, "conn-1");

            // Act
            var reconnected = _service.UserConnect(userId, "conn-2");

            // Assert
            Assert.True(reconnected);
            Assert.True(_service.IsUserActive(userId));
        }

        [Fact]
        public void MultipleUsers_TrackedIndependently()
        {
            // Arrange
            var user1 = Guid.NewGuid();
            var user2 = Guid.NewGuid();

            // Act
            var user1FirstConnect = _service.UserConnect(user1, "u1-conn-1");
            var user2FirstConnect = _service.UserConnect(user2, "u2-conn-1");
            var user1Disconnect = _service.UserDisconnect(user1, "u1-conn-1");

            // Assert
            Assert.True(user1FirstConnect);
            Assert.True(user2FirstConnect);
            Assert.True(user1Disconnect);
            Assert.False(_service.IsUserActive(user1));
            Assert.True(_service.IsUserActive(user2));
        }

        [Fact]
        public async Task ConcurrentConnectAndDisconnect_MaintainsConsistentActiveState()
        {
            // Arrange
            var userId = Guid.NewGuid();
            const int connectionCount = 100;
            var connectionIds = Enumerable.Range(0, connectionCount)
                .Select(i => $"conn-{i}")
                .ToArray();

            // Act - connect all concurrently
            await Task.WhenAll(connectionIds.Select(id => Task.Run(() => _service.UserConnect(userId, id))));

            // Assert active while connected
            Assert.True(_service.IsUserActive(userId));

            // Act - disconnect all except one concurrently
            await Task.WhenAll(connectionIds.Skip(1).Select(id => Task.Run(() => _service.UserDisconnect(userId, id))));

            // Assert still active with 1 connection left
            Assert.True(_service.IsUserActive(userId));

            // Act - disconnect final connection
            var finalDisconnect = _service.UserDisconnect(userId, connectionIds[0]);

            // Assert inactive
            Assert.True(finalDisconnect);
            Assert.False(_service.IsUserActive(userId));
        }
    }
}

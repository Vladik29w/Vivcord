using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.Azure.SignalR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Azure;
using Microsoft.IdentityModel.Tokens;
using Scalar.AspNetCore;
using System.Text;
using Vivcord.Server.DbContext;
using Vivcord.Server.Extensions;
using Vivcord.Server.Hubs;
using Vivcord.Server.Infastructure.Api;
using Vivcord.Server.Infastructure.Jwt;
using Vivcord.Server.Services;
using Vivcord.Server.Services.FriendCommandService;
using Vivcord.Server.Services.FriendQueryService;
using Vivcord.Server.Services.MessagingServices;


var builder = WebApplication.CreateBuilder(args);

// Add services to the container.
builder.Services.AddSingleton(TimeProvider.System);

builder.Services.AddOptions<JwtOptions>()
    .BindConfiguration(JwtOptions.SectionName)
    .ValidateDataAnnotations()
    .ValidateOnStart();

//scoped
builder.Services.AddScoped<ITokenService, TokenService>();
builder.Services.AddScoped<IAccountService, AccountService>();
builder.Services.AddScoped<IContactService, ContactService>();
builder.Services.AddScoped<IConversationQueryService, ConversationQueryService>();
builder.Services.AddScoped<IConversationCommandService, ConversationCommandService>();
builder.Services.AddScoped<IMessageReadingService, MessageReadingService>();
builder.Services.AddScoped<IMessageSendingService, MessageSendingService>();
builder.Services.AddScoped<IMessageReactingService, MessageReactingService>();
builder.Services.AddScoped<IFriendCommandService, FriendCommandService>();
builder.Services.AddScoped<IFriendQueryService, FriendQueryService>();
builder.Services.AddScoped<IVoiceChatService, VoiceChatService>();
builder.Services.AddScoped<IProfileService, ProfileService>();
builder.Services.AddScoped<IGroupService, GroupService>();
//singelton
builder.Services.AddSingleton<IUserStatusService, UserStatusService>();
builder.Services.AddSingleton<IBlobStorageService, BlobStorageService>();
//http client
builder.Services.AddHttpClient<IKlipyService, KlipyService>(); builder.Services.AddSingleton<IBlobStorageService, BlobStorageService>();

//Azure SignalR
var signalRBuilder = builder.Services.AddSignalR()
    .AddJsonProtocol(options =>
    {
        options.PayloadSerializerOptions.NumberHandling =
            System.Text.Json.Serialization.JsonNumberHandling.AllowReadingFromString;
    });
var azureSignalRConnectionString = builder.Configuration.GetConnectionString("AzureSignalR");
if (!string.IsNullOrWhiteSpace(azureSignalRConnectionString))
{
    signalRBuilder.AddAzureSignalR(options =>
    {
        options.ConnectionString = azureSignalRConnectionString;
    });
}
//Azure communication services
var emailConnectionString = builder.Configuration.GetConnectionString("AzureCommunicationServices")
    ?? builder.Configuration["AzureCommunicationService:ConnectionString"];
var emailEndpoint = builder.Configuration["AzureCommunicationService:Endpoint"];
var emailKey = builder.Configuration["AzureCommunicationService:Key"];

if (!string.IsNullOrWhiteSpace(emailConnectionString))
{
    builder.Services.AddAzureClients(clientBuilder =>
    {
        clientBuilder.AddEmailClient(emailConnectionString);
    });
}
else if (!string.IsNullOrWhiteSpace(emailEndpoint) && !string.IsNullOrWhiteSpace(emailKey))
{
    builder.Services.AddAzureClients(clientBuilder =>
    {
        clientBuilder.AddEmailClient(new Uri(emailEndpoint), new Azure.AzureKeyCredential(emailKey));
    });
}

builder.Services.AddControllers();
builder.Services.AddOpenApi();
// CORS
builder.Services.AddVivcordCors(builder.Configuration);
//Database
builder.Services.AddDbContext<MainDbContext>(options =>
    options.UseSqlServer(builder.Configuration.GetConnectionString("DefaultConnection")));
//Identity and roles
builder.Services.AddVivcordIdentity();
//JWT
var jwtOptions = builder.Configuration.GetSection(JwtOptions.SectionName).Get<JwtOptions>()
    ?? throw new InvalidOperationException("JwtSetting section is not configured.");
var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtOptions.Key));

builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
})
.AddJwtBearer(options =>
{
    options.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuerSigningKey = true,
        IssuerSigningKey = key,
        ValidateIssuer = true,
        ValidateAudience = true,
        ValidIssuer = jwtOptions.VivcordServer,
        ValidAudience = jwtOptions.VivcordClient,
    };
    options.Events = new JwtBearerEvents
    {
        OnMessageReceived = context =>
        {
            var token = context.Request.Cookies["jwt"];
            if (!string.IsNullOrEmpty(token))
            {
                context.Token = token;
            }
            return Task.CompletedTask;
        }
    };
});

var app = builder.Build();

using (var scope = app.Services.CreateScope())
{
    var services = scope.ServiceProvider;
    try
    {
        var context = services.GetRequiredService<MainDbContext>();
        context.Database.Migrate();
    }
    catch (Exception ex)
    {
        var logger = services.GetRequiredService<ILogger<Program>>();
        logger.LogError(ex, "Failed to apply database migrations on startup.");
        throw;
    }
}

app.UseDefaultFiles();
app.MapStaticAssets();

// Configure the HTTP request pipeline.
if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}
app.MapScalarApiReference(options =>
{
    options
        .AddPreferredSecuritySchemes("https")
        .WithTitle("VivcordServer")
        .WithTheme(ScalarTheme.DeepSpace)
        .WithDefaultHttpClient(ScalarTarget.CSharp, ScalarClient.HttpClient);
});

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Error");
    app.UseHsts();
}

if (!app.Environment.IsDevelopment())
{
    app.UseHttpsRedirection();
}

app.UseCors("AllowAngularOrigin");

app.UseAuthentication();

app.UseAuthorization();

app.MapControllers();

app.MapHub<ChatHub>("/hubs/chat");

app.MapFallbackToFile("/index.html");

app.Run();

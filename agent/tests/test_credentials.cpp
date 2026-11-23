#include "sscope/cli_options.h"
#include "sscope/registration/registration.h"

#include <cstdlib>
#include <gtest/gtest.h>

// These tests use lambda injection to prove load_api_key() call behavior
// without touching the macOS Keychain.

TEST(CredentialsTest, NoServerUrl_LoadApiKeyNotCalled) {
    bool api_key_loaded = false;
    sscope::Options opts; // server_url = ""
    auto result = sscope::apply_stored_credentials_impl(
        opts,
        [] { return std::string(""); },
        [&] { api_key_loaded = true; return std::string("mock-key"); }
    );
    EXPECT_FALSE(api_key_loaded);
    EXPECT_TRUE(result.api_key.empty());
}

TEST(CredentialsTest, WithServerUrl_LoadApiKeyCalled) {
    bool api_key_loaded = false;
    sscope::Options opts; // server_url = ""
    auto result = sscope::apply_stored_credentials_impl(
        opts,
        [] { return std::string("http://localhost:3000"); },
        [&] { api_key_loaded = true; return std::string("mock-key"); }
    );
    EXPECT_TRUE(api_key_loaded);
    EXPECT_EQ(result.api_key, "mock-key");
    EXPECT_EQ(result.server_url, "http://localhost:3000");
}

TEST(CredentialsTest, ExplicitServerUrl_LoadServerUrlNotCalled) {
    bool server_url_loaded = false;
    sscope::Options opts;
    opts.server_url = "http://explicit:3000";
    auto result = sscope::apply_stored_credentials_impl(
        opts,
        [&] { server_url_loaded = true; return std::string("http://stored:3000"); },
        [] { return std::string(""); }
    );
    EXPECT_FALSE(server_url_loaded);
    EXPECT_EQ(result.server_url, "http://explicit:3000");
}

TEST(CredentialsTest, ExplicitApiKey_LoadApiKeyNotCalled) {
    bool api_key_loaded = false;
    sscope::Options opts;
    opts.server_url = "http://localhost:3000";
    opts.api_key    = "provided-key";
    auto result = sscope::apply_stored_credentials_impl(
        opts,
        [] { return std::string("http://stored:3000"); },
        [&] { api_key_loaded = true; return std::string("mock-key"); }
    );
    EXPECT_FALSE(api_key_loaded);
    EXPECT_EQ(result.api_key, "provided-key");
}

// ── Env var credential loading ────────────────────────────────────────────────
// These tests call the real load_server_url() and load_api_key() functions
// and verify that SSCOPE_SERVER_URL / SSCOPE_API_KEY take priority over the
// config file and Keychain respectively.

TEST(CredentialsEnvVarTest, LoadServerUrl_ReadsEnvVar) {
    ::unsetenv("SSCOPE_SERVER_URL");
    ::setenv("SSCOPE_SERVER_URL", "http://envtest:9999", 1);
    const std::string url = sscope::load_server_url();
    ::unsetenv("SSCOPE_SERVER_URL");
    EXPECT_EQ(url, "http://envtest:9999");
}

TEST(CredentialsEnvVarTest, LoadServerUrl_EmptyEnvVar_FallsThrough) {
    ::unsetenv("SSCOPE_SERVER_URL");
    // With no env var and an isolated HOME (no config.json), returns "".
    const char* real_home = ::getenv("HOME");
    ::setenv("HOME", "/tmp/sscope_no_such_home_xyz_test", 1);
    const std::string url = sscope::load_server_url();
    if (real_home) ::setenv("HOME", real_home, 1); else ::unsetenv("HOME");
    EXPECT_EQ(url, "");
}

TEST(CredentialsEnvVarTest, LoadApiKey_ReadsEnvVar) {
    ::unsetenv("SSCOPE_API_KEY");
    ::setenv("SSCOPE_API_KEY", "test-key-from-env-var", 1);
    const std::string key = sscope::load_api_key();
    ::unsetenv("SSCOPE_API_KEY");
    EXPECT_EQ(key, "test-key-from-env-var");
}

TEST(CredentialsEnvVarTest, LoadApiKey_EmptyEnvVar_ReturnsEmptyWithIsolatedHome) {
    ::unsetenv("SSCOPE_API_KEY");
    // Redirect HOME to an empty dir so device_id doesn't exist → returns ""
    // without attempting a Keychain lookup.
    const char* real_home = ::getenv("HOME");
    ::setenv("HOME", "/tmp/sscope_no_such_home_xyz_test", 1);
    const std::string key = sscope::load_api_key();
    if (real_home) ::setenv("HOME", real_home, 1); else ::unsetenv("HOME");
    EXPECT_EQ(key, "");
}

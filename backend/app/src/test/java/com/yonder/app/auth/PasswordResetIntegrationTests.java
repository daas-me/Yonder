package com.yonder.app.auth;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.CopyOnWriteArrayList;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.util.UriComponentsBuilder;

import com.yonder.app.auth.dto.RegisterRequest;
import com.yonder.app.auth.entity.PasswordResetTokenEntity;
import com.yonder.app.auth.repository.PasswordResetTokenRepository;
import com.yonder.app.auth.repository.UserRepository;
import com.yonder.app.auth.service.PasswordResetEmailException;
import com.yonder.app.auth.service.PasswordResetEmailSender;
import com.yonder.app.auth.service.UserService;

import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;

@SpringBootTest
@ActiveProfiles("test")
@Import(PasswordResetIntegrationTests.TestEmailConfiguration.class)
class PasswordResetIntegrationTests {
    private static final String EMAIL = "password-reset-test@yonder.ph";
    private static final String PASSWORD = "testpass123";
    private MockMvc mvc;

    @Autowired
    private WebApplicationContext applicationContext;

    @Autowired
    private UserRepository users;

    @Autowired
    private UserService userService;

    @Autowired
    private PasswordResetTokenRepository resetTokens;

    @Autowired
    private RecordingEmailSender emailSender;

    @BeforeEach
    void setUp() {
        mvc = MockMvcBuilders.webAppContextSetup(applicationContext).apply(springSecurity()).build();
        users.deleteAll();
        userService.register(new RegisterRequest("Reset Traveler", EMAIL, PASSWORD));
        emailSender.clear();
    }

    @Test
    void resetRequestDoesNotRevealWhetherAnAccountExists() throws Exception {
        String existing = mvc.perform(post("/api/auth/password-reset/request").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"password-reset-test@yonder.ph"}
                                """))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.message").value(
                        "If an account exists for that email, a password reset link has been sent."))
                .andReturn()
                .getResponse()
                .getContentAsString();

        String missing = mvc.perform(post("/api/auth/password-reset/request").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"missing-password-reset@yonder.ph"}
                                """))
                .andExpect(status().isAccepted())
                .andReturn()
                .getResponse()
                .getContentAsString();

        assertTrue(emailSender.awaitAttempt());
        assertEquals(existing, missing);
        assertEquals(1, emailSender.sent().size());
        assertEquals(1, resetTokens.count());
    }

    @Test
    void resetTokenIsHashedSingleUseAndChangesThePassword() throws Exception {
        String token = requestResetToken();
        PasswordResetTokenEntity stored = resetTokens.findAll().getFirst();
        assertEquals(64, stored.getTokenHash().length());
        assertNotEquals(token, stored.getTokenHash());

        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"token":"%s","newPassword":"SecurePass123!"}
                                """.formatted(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.message").value("Password updated. You can now sign in."));

        mvc.perform(post("/api/auth/login").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"password-reset-test@yonder.ph","password":"SecurePass123!"}
                                """))
                .andExpect(status().isOk());

        mvc.perform(post("/api/auth/login").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"password-reset-test@yonder.ph","password":"testpass123"}
                                """))
                .andExpect(status().isUnauthorized());

        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"token":"%s","newPassword":"AnotherPass123!"}
                                """.formatted(token)))
                .andExpect(status().isBadRequest());
    }

    @Test
    void expiredAndUnknownTokensAreRejected() throws Exception {
        String token = requestResetToken();
        PasswordResetTokenEntity stored = resetTokens.findAll().getFirst();
        stored.setCreatedAt(Instant.now().minus(Duration.ofHours(1)));
        stored.setExpiresAt(Instant.now().minusSeconds(1));
        resetTokens.saveAndFlush(stored);

        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"token":"%s","newPassword":"SecurePass123!"}
                                """.formatted(token)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message").value("This password reset link is invalid or expired."));

        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"token":"invalid-token","newPassword":"SecurePass123!"}
                                """))
                .andExpect(status().isBadRequest());
    }

    @Test
    void changingThePasswordWhileSignedInInvalidatesPendingResetLinks() throws Exception {
        String token = requestResetToken();

        mvc.perform(put("/api/me/password").with(user(EMAIL)).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"currentPassword":"testpass123","newPassword":"CurrentChange123!"}
                                """))
                .andExpect(status().isOk());

        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"token":"%s","newPassword":"SecurePass123!"}
                                """.formatted(token)))
                .andExpect(status().isBadRequest());
    }

    @Test
    void emailDeliveryFailureRemainsEnumerationSafe() throws Exception {
        emailSender.setFail(true);

        mvc.perform(post("/api/auth/password-reset/request").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"password-reset-test@yonder.ph"}
                                """))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.message").value(
                        "If an account exists for that email, a password reset link has been sent."));

        assertTrue(emailSender.awaitAttempt());
        assertEquals(1, resetTokens.count());
    }

    private String requestResetToken() throws Exception {
        mvc.perform(post("/api/auth/password-reset/request").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"email":"password-reset-test@yonder.ph"}
                                """))
                .andExpect(status().isAccepted());
        assertTrue(emailSender.awaitAttempt());
        assertEquals(1, emailSender.sent().size());
        return UriComponentsBuilder.fromUriString(emailSender.sent().getFirst().resetUrl())
                .build()
                .getQueryParams()
                .getFirst("token");
    }

    @TestConfiguration
    static class TestEmailConfiguration {
        @Bean
        @Primary
        RecordingEmailSender recordingEmailSender() {
            return new RecordingEmailSender();
        }
    }

    static class RecordingEmailSender implements PasswordResetEmailSender {
        private final List<SentResetEmail> sent = new CopyOnWriteArrayList<>();
        private volatile boolean fail;
        private CountDownLatch attemptLatch = new CountDownLatch(1);

        @Override
        public void send(String recipient, String resetUrl, String idempotencyKey) {
            if (fail) {
                attemptLatch.countDown();
                throw new PasswordResetEmailException("Test email delivery failure");
            }
            sent.add(new SentResetEmail(recipient, resetUrl, idempotencyKey));
            attemptLatch.countDown();
        }

        List<SentResetEmail> sent() {
            return sent;
        }

        void setFail(boolean fail) {
            this.fail = fail;
        }

        void clear() {
            sent.clear();
            fail = false;
            attemptLatch = new CountDownLatch(1);
        }

        boolean awaitAttempt() throws InterruptedException {
            return attemptLatch.await(5, TimeUnit.SECONDS);
        }
    }

    record SentResetEmail(String recipient, String resetUrl, String idempotencyKey) {
    }
}

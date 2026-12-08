package com.yonder.app.auth.service;

import java.util.List;
import java.util.Map;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.ResourceAccessException;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

@Service
public class ResendPasswordResetEmailSender implements PasswordResetEmailSender {
    private static final int MAX_ATTEMPTS = 3;

    private final String apiKey;
    private final String templateId;
    private final String from;
    private final RestClient resendClient;

    @Autowired
    public ResendPasswordResetEmailSender(
            @Value("${yonder.password-reset.resend.api-key:}") String apiKey,
            @Value("${yonder.password-reset.resend.template-id:}") String templateId,
            @Value("${yonder.password-reset.resend.from:Yonder <onboarding@resend.dev>}") String from) {
        this(apiKey, templateId, from, RestClient.builder());
    }

    ResendPasswordResetEmailSender(
            String apiKey,
            String templateId,
            String from,
            RestClient.Builder restClientBuilder) {
        this.apiKey = apiKey;
        this.templateId = templateId;
        this.from = from;
        this.resendClient = restClientBuilder.baseUrl("https://api.resend.com").build();
    }

    @Override
    public void send(String recipient, String resetUrl, String idempotencyKey) {
        if (apiKey.isBlank() || templateId.isBlank() || from.isBlank()) {
            throw new PasswordResetEmailException("Resend password reset email settings are incomplete");
        }
        Map<String, Object> body = Map.of(
                "from", from,
                "to", List.of(recipient),
                "template", Map.of(
                        "id", templateId,
                        "variables", Map.of("RESET_URL", resetUrl)));
        for (int attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
            try {
                resendClient.post()
                        .uri("/emails")
                        .header("Authorization", "Bearer " + apiKey)
                        .header("Idempotency-Key", idempotencyKey)
                        .contentType(MediaType.APPLICATION_JSON)
                        .body(body)
                        .retrieve()
                        .toBodilessEntity();
                return;
            } catch (RestClientResponseException exception) {
                HttpStatusCode status = exception.getStatusCode();
                if (!isRetryable(status) || attempt == MAX_ATTEMPTS) {
                    throw new PasswordResetEmailException(
                            "Resend rejected the password reset email (HTTP " + status.value() + ")", exception);
                }
            } catch (ResourceAccessException exception) {
                if (attempt == MAX_ATTEMPTS) {
                    throw new PasswordResetEmailException("Could not reach Resend to send a password reset email", exception);
                }
            } catch (RestClientException exception) {
                throw new PasswordResetEmailException("Could not send the password reset email through Resend", exception);
            }
            pauseBeforeRetry(attempt);
        }
    }

    private boolean isRetryable(HttpStatusCode status) {
        return status.value() == 429 || status.is5xxServerError();
    }

    private void pauseBeforeRetry(int attempt) {
        try {
            Thread.sleep(250L * attempt);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new PasswordResetEmailException("Interrupted while retrying the password reset email", exception);
        }
    }
}

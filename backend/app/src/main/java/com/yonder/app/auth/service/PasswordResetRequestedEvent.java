package com.yonder.app.auth.service;

public record PasswordResetRequestedEvent(String recipient, String resetUrl, String idempotencyKey) {
}

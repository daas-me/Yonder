package com.yonder.app.auth.service;

public interface PasswordResetEmailSender {
    void send(String recipient, String resetUrl, String idempotencyKey);
}

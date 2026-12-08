package com.yonder.app.auth.service;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalEventListener;

@Component
public class PasswordResetEmailListener {
    private static final Logger logger = LoggerFactory.getLogger(PasswordResetEmailListener.class);

    private final PasswordResetEmailSender emailSender;

    public PasswordResetEmailListener(PasswordResetEmailSender emailSender) {
        this.emailSender = emailSender;
    }

    @Async
    @TransactionalEventListener(phase = TransactionPhase.AFTER_COMMIT)
    public void send(PasswordResetRequestedEvent event) {
        try {
            emailSender.send(event.recipient(), event.resetUrl(), event.idempotencyKey());
        } catch (PasswordResetEmailException exception) {
            logger.error("Password reset email delivery failed", exception);
        }
    }
}

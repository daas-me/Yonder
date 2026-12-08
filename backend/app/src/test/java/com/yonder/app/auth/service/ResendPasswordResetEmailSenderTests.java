package com.yonder.app.auth.service;

import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class ResendPasswordResetEmailSenderTests {
    @Test
    void sendsThePublishedTemplateWithItsResetUrlVariable() {
        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("https://api.resend.com/emails"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(header("Authorization", "Bearer re_test_key"))
                .andExpect(header("Idempotency-Key", "password-reset-test"))
                .andExpect(content().contentType(MediaType.APPLICATION_JSON))
                .andExpect(content().json("""
                        {
                          "from": "Yonder <onboarding@resend.dev>",
                          "to": ["traveler@yonder.ph"],
                          "template": {
                            "id": "test-template-id",
                            "variables": {
                              "RESET_URL": "https://yonder.example/reset-password?token=sample"
                            }
                          }
                        }
                        """))
                .andRespond(withSuccess());

        ResendPasswordResetEmailSender sender = new ResendPasswordResetEmailSender(
                "re_test_key", "test-template-id", "Yonder <onboarding@resend.dev>", builder);
        sender.send(
                "traveler@yonder.ph",
                "https://yonder.example/reset-password?token=sample",
                "password-reset-test");

        server.verify();
    }
}

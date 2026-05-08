const express = require("express");
const router = express.Router();
const Beneficiary = require("../models/beneficiary");
const milestoneCelebrationService = require("../services/milestoneCelebrationService");

/**
 * POST /webhooks/ses-bounces
 * Handle AWS SES bounce notifications via SNS
 */
router.post("/ses-bounces", async (req, res) => {
  try {
    // Log the incoming request for debugging
    console.log("SES webhook received:", JSON.stringify(req.body, null, 2));

    // Handle SNS subscription confirmation
    if (req.body.Type === "SubscriptionConfirmation" && req.body.SubscribeURL) {
      console.log("Confirming SNS subscription");
      const axios = require("axios");
      await axios.get(req.body.SubscribeURL);
      return res.status(200).json({ message: "Subscription confirmed" });
    }

    // Handle SNS notification (contains SES bounce message)
    if (req.body.Type === "Notification" && req.body.Message) {
      const message = JSON.parse(req.body.Message);

      // Process bounce notifications
      if (message.notificationType === "bounce") {
        const bounce = message.bounce;
        console.log("Processing bounce notification:", bounce);

        // Handle bounced recipients
        for (const recipient of bounce.bouncedRecipients) {
          const emailAddress = recipient.emailAddress;
          console.log(`Marking email as invalid: ${emailAddress}`);

          // Update all beneficiaries with this email address
          await Beneficiary.update(
            { email_valid: false },
            {
              where: {
                email: require("../util/cryptoUtils").encryptEmail(
                  emailAddress,
                ),
                email_valid: true, // Only update if currently marked as valid
              },
            },
          );

          console.log(
            `Updated beneficiaries with email ${emailAddress} as invalid`,
          );
        }
      }

      // Process complaint notifications
      if (message.notificationType === "complaint") {
        const complaint = message.complaint;
        console.log("Processing complaint notification:", complaint);

        // Handle complained recipients
        for (const recipient of complaint.complainedRecipients) {
          const emailAddress = recipient.emailAddress;
          console.log(
            `Marking email as invalid due to complaint: ${emailAddress}`,
          );

          // Update all beneficiaries with this email address
          await Beneficiary.update(
            { email_valid: false },
            {
              where: {
                email: require("../util/cryptoUtils").encryptEmail(
                  emailAddress,
                ),
                email_valid: true, // Only update if currently marked as valid
              },
            },
          );

          console.log(
            `Updated beneficiaries with email ${emailAddress} as invalid due to complaint`,
          );
        }
      }
    }

    res.status(200).json({ message: "Webhook processed successfully" });
  } catch (error) {
    console.error("Error processing SES webhook:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * POST /webhooks/milestone-celebration
 * Trigger celebration webhooks for major vesting milestones
 */
router.post("/milestone-celebration", async (req, res) => {
  try {
    const { milestone_id } = req.body;

    if (!milestone_id) {
      return res.status(400).json({ 
        error: "Missing required parameter: milestone_id" 
      });
    }

    console.log(`Triggering milestone celebration for milestone: ${milestone_id}`);
    
    const result = await milestoneCelebrationService.triggerCelebration(milestone_id);
    
    res.status(200).json({
      message: "Milestone celebration webhooks triggered",
      ...result
    });

  } catch (error) {
    console.error("Error processing milestone celebration webhook:", error);
    res.status(500).json({ 
      error: "Internal server error",
      details: error.message 
    });
  }
});

/**
 * POST /webhooks/celebration-config
 * Create a new milestone celebration webhook configuration
 */
router.post("/celebration-config", async (req, res) => {
  try {
    const webhook = await milestoneCelebrationService.createWebhook(req.body);
    
    res.status(201).json({
      message: "Celebration webhook created successfully",
      webhook
    });

  } catch (error) {
    console.error("Error creating celebration webhook:", error);
    res.status(500).json({ 
      error: "Internal server error",
      details: error.message 
    });
  }
});

/**
 * GET /webhooks/celebration-config/:organizationId
 * Get all celebration webhooks for an organization
 */
router.get("/celebration-config/:organizationId", async (req, res) => {
  try {
    const { organizationId } = req.params;
    const webhooks = await milestoneCelebrationService.getWebhooks(organizationId);
    
    res.status(200).json({
      message: "Celebration webhooks retrieved successfully",
      webhooks
    });

  } catch (error) {
    console.error("Error fetching celebration webhooks:", error);
    res.status(500).json({ 
      error: "Internal server error",
      details: error.message 
    });
  }
});

/**
 * PUT /webhooks/celebration-config/:webhookId
 * Update a celebration webhook configuration
 */
router.put("/celebration-config/:webhookId", async (req, res) => {
  try {
    const { webhookId } = req.params;
    const webhook = await milestoneCelebrationService.updateWebhook(webhookId, req.body);
    
    res.status(200).json({
      message: "Celebration webhook updated successfully",
      webhook
    });

  } catch (error) {
    console.error("Error updating celebration webhook:", error);
    res.status(500).json({ 
      error: "Internal server error",
      details: error.message 
    });
  }
});

/**
 * DELETE /webhooks/celebration-config/:webhookId
 * Delete a celebration webhook configuration
 */
router.delete("/celebration-config/:webhookId", async (req, res) => {
  try {
    const { webhookId } = req.params;
    await milestoneCelebrationService.deleteWebhook(webhookId);
    
    res.status(200).json({
      message: "Celebration webhook deleted successfully"
    });

  } catch (error) {
    console.error("Error deleting celebration webhook:", error);
    res.status(500).json({ 
      error: "Internal server error",
      details: error.message 
    });
  }
});

/**
 * POST /webhooks/stripe
 * Handle Stripe webhook events
 */
router.post("/stripe", async (req, res) => {
  try {
    const stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);
    const sig = req.headers["stripe-signature"];
    const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

    if (!sig || !webhookSecret) {
      console.warn("Stripe webhook missing signature or secret");
      return res.status(400).json({ error: "Webhook signature verification failed" });
    }

    // Verify webhook signature
    const event = stripe.webhooks.constructEvent(req.body, sig, webhookSecret);

    console.log(`Stripe webhook received: ${event.type}`);

    switch (event.type) {
      case "invoice.payment_succeeded":
        await handleInvoicePaymentSucceeded(event.data.object);
        break;

      case "customer.subscription.deleted":
        await handleCustomerSubscriptionDeleted(event.data.object);
        break;

      default:
        console.log(`Unhandled webhook event type: ${event.type}`);
    }

    res.status(200).json({ received: true });
  } catch (error) {
    console.error("Stripe webhook error:", error);
    if (error.type === "StripeSignatureError") {
      return res.status(400).json({ error: "Webhook signature verification failed" });
    }
    res.status(500).json({ error: "Webhook processing failed" });
  }
});

/**
 * Handle invoice.payment_succeeded event
 */
async function handleInvoicePaymentSucceeded(invoice) {
  try {
    console.log(`Payment succeeded for subscription: ${invoice.subscription}`);
    
    const { Subscription } = require("../models");
    
    // Update subscription status in database
    const subscription = await Subscription.findOne({
      where: { stripe_subscription_id: invoice.subscription }
    });

    if (subscription) {
      await subscription.update({
        status: "active",
        updated_at: new Date(),
      });

      console.log(`Updated subscription ${invoice.subscription} to active status`);
    } else {
      console.warn(`Subscription ${invoice.subscription} not found in database`);
    }

    // TODO: Send payment confirmation email
    // TODO: Grant access to premium features
    
  } catch (error) {
    console.error("Error handling invoice.payment_succeeded:", error);
    throw error;
  }
}

/**
 * Handle customer.subscription.deleted event
 */
async function handleCustomerSubscriptionDeleted(subscription) {
  try {
    console.log(`Subscription deleted: ${subscription.id}`);
    
    const { Subscription } = require("../models");
    
    // Update subscription status in database
    const dbSubscription = await Subscription.findOne({
      where: { stripe_subscription_id: subscription.id }
    });

    if (dbSubscription) {
      await dbSubscription.update({
        status: "canceled",
        canceled_at: new Date(),
        cancel_at_period_end: false,
        updated_at: new Date(),
      });

      console.log(`Updated subscription ${subscription.id} to canceled status`);
    } else {
      console.warn(`Subscription ${subscription.id} not found in database`);
    }

    // TODO: Send cancellation confirmation email
    // TODO: Revoke access to premium features
    
  } catch (error) {
    console.error("Error handling customer.subscription.deleted:", error);
    throw error;
  }
}

// Export handler functions for testing
module.exports = {
  router,
  handleInvoicePaymentSucceeded,
  handleCustomerSubscriptionDeleted,
};

const request = require('supertest');
const { app } = require('../src/index');
const { Subscription } = require('../src/models');

// Mock Stripe
jest.mock('stripe', () => {
  return jest.fn().mockImplementation(() => ({
    webhooks: {
      constructEvent: jest.fn(),
    },
  }));
});

const stripe = require('stripe');

describe('Webhook Endpoints', () => {
  beforeEach(async () => {
    // Clean up database
    await Subscription.destroy({ where: {} });
  });

  describe('POST /webhooks/stripe', () => {
    const webhookSecret = 'whsec_test_secret';
    
    beforeEach(() => {
      process.env.STRIPE_WEBHOOK_SECRET = webhookSecret;
    });

    afterEach(() => {
      delete process.env.STRIPE_WEBHOOK_SECRET;
    });

    describe('Happy Path', () => {
      test('should handle invoice.payment_succeeded event', async () => {
        // Create test subscription
        const testSubscription = await Subscription.create({
          user_address: '0x1234567890123456789012345678901234567890',
          stripe_subscription_id: 'sub_1234567890',
          stripe_customer_id: 'cus_1234567890',
          price_id: 'price_1234567890',
          status: 'incomplete',
          current_period_start: new Date(),
          current_period_end: new Date(),
          created_at: new Date(),
          updated_at: new Date(),
        });

        const mockEvent = {
          type: 'invoice.payment_succeeded',
          data: {
            object: {
              subscription: 'sub_1234567890',
              id: 'in_1234567890',
              paid: true,
            },
          },
        };

        stripe.webhooks.constructEvent.mockReturnValue(mockEvent);

        const response = await request(app)
          .post('/webhooks/stripe')
          .set('stripe-signature', 'test_signature')
          .send(JSON.stringify(mockEvent))
          .expect(200);

        expect(response.body.received).toBe(true);

        // Verify subscription was updated
        await testSubscription.reload();
        expect(testSubscription.status).toBe('active');
      });

      test('should handle customer.subscription.deleted event', async () => {
        // Create test subscription
        const testSubscription = await Subscription.create({
          user_address: '0x1234567890123456789012345678901234567890',
          stripe_subscription_id: 'sub_1234567890',
          stripe_customer_id: 'cus_1234567890',
          price_id: 'price_1234567890',
          status: 'active',
          current_period_start: new Date(),
          current_period_end: new Date(),
          created_at: new Date(),
          updated_at: new Date(),
        });

        const mockEvent = {
          type: 'customer.subscription.deleted',
          data: {
            object: {
              id: 'sub_1234567890',
              status: 'canceled',
              canceled_at: Math.floor(Date.now() / 1000),
            },
          },
        };

        stripe.webhooks.constructEvent.mockReturnValue(mockEvent);

        const response = await request(app)
          .post('/webhooks/stripe')
          .set('stripe-signature', 'test_signature')
          .send(JSON.stringify(mockEvent))
          .expect(200);

        expect(response.body.received).toBe(true);

        // Verify subscription was updated
        await testSubscription.reload();
        expect(testSubscription.status).toBe('canceled');
        expect(testSubscription.canceled_at).toBeTruthy();
        expect(testSubscription.cancel_at_period_end).toBe(false);
      });

      test('should handle unhandled event types gracefully', async () => {
        const mockEvent = {
          type: 'customer.created',
          data: {
            object: {
              id: 'cus_1234567890',
            },
          },
        };

        stripe.webhooks.constructEvent.mockReturnValue(mockEvent);

        const response = await request(app)
          .post('/webhooks/stripe')
          .set('stripe-signature', 'test_signature')
          .send(JSON.stringify(mockEvent))
          .expect(200);

        expect(response.body.received).toBe(true);
      });
    });

    describe('Error Handling', () => {
      test('should return 400 when signature is missing', async () => {
        const response = await request(app)
          .post('/webhooks/stripe')
          .send(JSON.stringify({ type: 'test' }))
          .expect(400);

        expect(response.body.error).toBe('Webhook signature verification failed');
      });

      test('should return 400 when webhook secret is not configured', async () => {
        delete process.env.STRIPE_WEBHOOK_SECRET;

        const response = await request(app)
          .post('/webhooks/stripe')
          .set('stripe-signature', 'test_signature')
          .send(JSON.stringify({ type: 'test' }))
          .expect(400);

        expect(response.body.error).toBe('Webhook signature verification failed');
      });

      test('should return 400 when signature verification fails', async () => {
        stripe.webhooks.constructEvent.mockImplementation(() => {
          const error = new Error('Invalid signature');
          error.type = 'StripeSignatureError';
          throw error;
        });

        const response = await request(app)
          .post('/webhooks/stripe')
          .set('stripe-signature', 'invalid_signature')
          .send(JSON.stringify({ type: 'test' }))
          .expect(400);

        expect(response.body.error).toBe('Webhook signature verification failed');
      });

      test('should return 500 for general processing errors', async () => {
        stripe.webhooks.constructEvent.mockImplementation(() => {
          throw new Error('General error');
        });

        const response = await request(app)
          .post('/webhooks/stripe')
          .set('stripe-signature', 'test_signature')
          .send(JSON.stringify({ type: 'test' }))
          .expect(500);

        expect(response.body.error).toBe('Webhook processing failed');
      });
    });

    describe('Edge Cases', () => {
      test('should handle invoice.payment_succeeded for non-existent subscription', async () => {
        const mockEvent = {
          type: 'invoice.payment_succeeded',
          data: {
            object: {
              subscription: 'sub_nonexistent',
              id: 'in_1234567890',
              paid: true,
            },
          },
        };

        stripe.webhooks.constructEvent.mockReturnValue(mockEvent);

        const response = await request(app)
          .post('/webhooks/stripe')
          .set('stripe-signature', 'test_signature')
          .send(JSON.stringify(mockEvent))
          .expect(200);

        expect(response.body.received).toBe(true);
        // Should not throw error, just log warning
      });

      test('should handle customer.subscription.deleted for non-existent subscription', async () => {
        const mockEvent = {
          type: 'customer.subscription.deleted',
          data: {
            object: {
              id: 'sub_nonexistent',
              status: 'canceled',
              canceled_at: Math.floor(Date.now() / 1000),
            },
          },
        };

        stripe.webhooks.constructEvent.mockReturnValue(mockEvent);

        const response = await request(app)
          .post('/webhooks/stripe')
          .set('stripe-signature', 'test_signature')
          .send(JSON.stringify(mockEvent))
          .expect(200);

        expect(response.body.received).toBe(true);
        // Should not throw error, just log warning
      });

      test('should handle malformed JSON gracefully', async () => {
        const response = await request(app)
          .post('/webhooks/stripe')
          .set('stripe-signature', 'test_signature')
          .set('Content-Type', 'application/json')
          .send('invalid json')
          .expect(400);

        // Should handle JSON parsing error
        expect(response.body.error).toBeTruthy();
      });
    });
  });

  describe('Webhook Event Handlers', () => {
    describe('handleInvoicePaymentSucceeded', () => {
      test('should update subscription status to active', async () => {
        const testSubscription = await Subscription.create({
          user_address: '0x1234567890123456789012345678901234567890',
          stripe_subscription_id: 'sub_1234567890',
          stripe_customer_id: 'cus_1234567890',
          price_id: 'price_1234567890',
          status: 'incomplete',
          current_period_start: new Date(),
          current_period_end: new Date(),
          created_at: new Date(),
          updated_at: new Date(),
        });

        const invoice = {
          subscription: 'sub_1234567890',
          id: 'in_1234567890',
          paid: true,
        };

        // Import and test the handler function directly
        const { handleInvoicePaymentSucceeded } = require('../src/routes/webhooks');
        await handleInvoicePaymentSucceeded(invoice);

        await testSubscription.reload();
        expect(testSubscription.status).toBe('active');
      });

      test('should handle database errors gracefully', async () => {
        const invoice = {
          subscription: 'sub_nonexistent',
          id: 'in_1234567890',
          paid: true,
        };

        // Mock database error
        const originalFindOne = Subscription.findOne;
        Subscription.findOne = jest.fn().mockRejectedValue(new Error('Database error'));

        const { handleInvoicePaymentSucceeded } = require('../src/routes/webhooks');

        await expect(handleInvoicePaymentSucceeded(invoice)).rejects.toThrow('Database error');

        // Restore original method
        Subscription.findOne = originalFindOne;
      });
    });

    describe('handleCustomerSubscriptionDeleted', () => {
      test('should update subscription status to canceled', async () => {
        const testSubscription = await Subscription.create({
          user_address: '0x1234567890123456789012345678901234567890',
          stripe_subscription_id: 'sub_1234567890',
          stripe_customer_id: 'cus_1234567890',
          price_id: 'price_1234567890',
          status: 'active',
          current_period_start: new Date(),
          current_period_end: new Date(),
          created_at: new Date(),
          updated_at: new Date(),
        });

        const subscription = {
          id: 'sub_1234567890',
          status: 'canceled',
          canceled_at: Math.floor(Date.now() / 1000),
        };

        // Import and test the handler function directly
        const { handleCustomerSubscriptionDeleted } = require('../src/routes/webhooks');
        await handleCustomerSubscriptionDeleted(subscription);

        await testSubscription.reload();
        expect(testSubscription.status).toBe('canceled');
        expect(testSubscription.canceled_at).toBeTruthy();
        expect(testSubscription.cancel_at_period_end).toBe(false);
      });

      test('should handle database errors gracefully', async () => {
        const subscription = {
          id: 'sub_nonexistent',
          status: 'canceled',
          canceled_at: Math.floor(Date.now() / 1000),
        };

        // Mock database error
        const originalFindOne = Subscription.findOne;
        Subscription.findOne = jest.fn().mockRejectedValue(new Error('Database error'));

        const { handleCustomerSubscriptionDeleted } = require('../src/routes/webhooks');

        await expect(handleCustomerSubscriptionDeleted(subscription)).rejects.toThrow('Database error');

        // Restore original method
        Subscription.findOne = originalFindOne;
      });
    });
  });
});

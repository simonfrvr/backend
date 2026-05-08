const request = require('supertest');
const { app } = require('../src/index');
const { User, Subscription } = require('../src/models');
const authService = require('../src/services/authService');

// Mock Stripe
jest.mock('stripe', () => {
  return jest.fn().mockImplementation(() => ({
    customers: {
      create: jest.fn(),
      retrieve: jest.fn(),
    },
    subscriptions: {
      create: jest.fn(),
      update: jest.fn(),
    },
    webhooks: {
      constructEvent: jest.fn(),
    },
  }));
});

const stripe = require('stripe');

describe('Subscription Endpoints', () => {
  let mockUser;
  let authToken;

  beforeEach(async () => {
    // Clean up database
    await User.destroy({ where: {} });
    await Subscription.destroy({ where: {} });

    // Create test user
    mockUser = await User.create({
      address: '0x1234567890123456789012345678901234567890',
      email: require('../src/util/cryptoUtils').encryptEmail('test@example.com'),
      role: 'user',
      created_at: new Date(),
      updated_at: new Date(),
    });

    // Mock authentication
    authToken = 'Bearer mock-token';
    const mockMiddleware = (req, res, next) => {
      req.user = { address: mockUser.address, role: mockUser.role };
      next();
    };

    // Mock authService.authenticate
    jest.spyOn(authService, 'authenticate').mockReturnValue(mockMiddleware);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('POST /api/subscriptions/create', () => {
    const validSubscriptionData = {
      priceId: 'price_1234567890',
      paymentMethodId: 'pm_1234567890',
    };

    describe('Happy Path', () => {
      test('should create subscription successfully for new customer', async () => {
        // Mock Stripe responses
        const mockCustomer = {
          id: 'cus_1234567890',
          email: 'test@example.com',
        };
        const mockSubscription = {
          id: 'sub_1234567890',
          status: 'incomplete',
          current_period_start: Math.floor(Date.now() / 1000),
          current_period_end: Math.floor(Date.now() / 1000) + 2592000, // 30 days
          latest_invoice: {
            payment_intent: {
              client_secret: 'pi_1234567890_secret_1234567890',
            },
          },
        };

        stripe.customers.create.mockResolvedValue(mockCustomer);
        stripe.subscriptions.create.mockResolvedValue(mockSubscription);

        const response = await request(app)
          .post('/api/subscriptions/create')
          .set('Authorization', authToken)
          .send(validSubscriptionData)
          .expect(200);

        expect(response.body.success).toBe(true);
        expect(response.body.data).toHaveProperty('subscriptionId', mockSubscription.id);
        expect(response.body.data).toHaveProperty('clientSecret', mockSubscription.latest_invoice.payment_intent.client_secret);
        expect(response.body.data).toHaveProperty('status', mockSubscription.status);

        // Verify Stripe calls
        expect(stripe.customers.create).toHaveBeenCalledWith({
          email: 'test@example.com',
          metadata: { userAddress: mockUser.address },
        });
        expect(stripe.subscriptions.create).toHaveBeenCalledWith({
          customer: mockCustomer.id,
          items: [{ price: validSubscriptionData.priceId }],
          payment_behavior: 'default_incomplete',
          payment_settings: {
            save_default_payment_method: 'on_subscription',
          },
          expand: ['latest_invoice.payment_intent'],
        });

        // Verify database record
        const subscription = await Subscription.findOne({
          where: { stripe_subscription_id: mockSubscription.id },
        });
        expect(subscription).toBeTruthy();
        expect(subscription.user_address).toBe(mockUser.address);
        expect(subscription.stripe_customer_id).toBe(mockCustomer.id);
        expect(subscription.price_id).toBe(validSubscriptionData.priceId);
      });

      test('should create subscription successfully for existing customer', async () => {
        // Update user with existing Stripe customer ID
        await mockUser.update({ stripe_customer_id: 'cus_existing' });

        const mockCustomer = {
          id: 'cus_existing',
          email: 'test@example.com',
        };
        const mockSubscription = {
          id: 'sub_1234567890',
          status: 'incomplete',
          current_period_start: Math.floor(Date.now() / 1000),
          current_period_end: Math.floor(Date.now() / 1000) + 2592000,
          latest_invoice: {
            payment_intent: {
              client_secret: 'pi_1234567890_secret_1234567890',
            },
          },
        };

        stripe.customers.retrieve.mockResolvedValue(mockCustomer);
        stripe.subscriptions.create.mockResolvedValue(mockSubscription);

        const response = await request(app)
          .post('/api/subscriptions/create')
          .set('Authorization', authToken)
          .send(validSubscriptionData)
          .expect(200);

        expect(response.body.success).toBe(true);
        expect(stripe.customers.retrieve).toHaveBeenCalledWith('cus_existing');
        expect(stripe.customers.create).not.toHaveBeenCalled();
      });
    });

    describe('Validation Errors', () => {
      test('should return 400 when priceId is missing', async () => {
        const invalidData = { ...validSubscriptionData };
        delete invalidData.priceId;

        const response = await request(app)
          .post('/api/subscriptions/create')
          .set('Authorization', authToken)
          .send(invalidData)
          .expect(400);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('priceId and paymentMethodId are required');
      });

      test('should return 400 when paymentMethodId is missing', async () => {
        const invalidData = { ...validSubscriptionData };
        delete invalidData.paymentMethodId;

        const response = await request(app)
          .post('/api/subscriptions/create')
          .set('Authorization', authToken)
          .send(invalidData)
          .expect(400);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('priceId and paymentMethodId are required');
      });

      test('should return 401 when not authenticated', async () => {
        const response = await request(app)
          .post('/api/subscriptions/create')
          .send(validSubscriptionData)
          .expect(401);

        expect(response.body.success).toBe(false);
      });
    });

    describe('Error Handling', () => {
      test('should handle Stripe API errors gracefully', async () => {
        stripe.customers.create.mockRejectedValue(new Error('Stripe API error'));

        const response = await request(app)
          .post('/api/subscriptions/create')
          .set('Authorization', authToken)
          .send(validSubscriptionData)
          .expect(500);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Stripe API error');
      });

      test('should handle database errors gracefully', async () => {
        // Mock Stripe success
        stripe.customers.create.mockResolvedValue({ id: 'cus_123' });
        stripe.subscriptions.create.mockResolvedValue({
          id: 'sub_123',
          status: 'incomplete',
          current_period_start: Math.floor(Date.now() / 1000),
          current_period_end: Math.floor(Date.now() / 1000) + 2592000,
          latest_invoice: { payment_intent: { client_secret: 'secret' } },
        });

        // Mock database error
        const originalCreate = Subscription.create;
        Subscription.create = jest.fn().mockRejectedValue(new Error('Database error'));

        const response = await request(app)
          .post('/api/subscriptions/create')
          .set('Authorization', authToken)
          .send(validSubscriptionData)
          .expect(500);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Database error');

        // Restore original method
        Subscription.create = originalCreate;
      });
    });
  });

  describe('POST /api/subscriptions/cancel', () => {
    let mockSubscription;

    beforeEach(async () => {
      // Create test subscription
      mockSubscription = await Subscription.create({
        user_address: mockUser.address,
        stripe_subscription_id: 'sub_1234567890',
        stripe_customer_id: 'cus_1234567890',
        price_id: 'price_1234567890',
        status: 'active',
        current_period_start: new Date(),
        current_period_end: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
        created_at: new Date(),
        updated_at: new Date(),
      });
    });

    describe('Happy Path', () => {
      test('should cancel subscription at period end', async () => {
        const mockCanceledSubscription = {
          id: 'sub_1234567890',
          status: 'active',
          cancel_at_period_end: true,
          canceled_at: null,
        };

        stripe.subscriptions.update.mockResolvedValue(mockCanceledSubscription);

        const response = await request(app)
          .post('/api/subscriptions/cancel')
          .set('Authorization', authToken)
          .send({ subscriptionId: 'sub_1234567890' })
          .expect(200);

        expect(response.body.success).toBe(true);
        expect(response.body.data.subscriptionId).toBe('sub_1234567890');
        expect(response.body.data.status).toBe('active');
        expect(response.body.data.cancelAtPeriodEnd).toBe(true);
        expect(response.body.data.canceledAt).toBeNull();

        // Verify Stripe call
        expect(stripe.subscriptions.update).toHaveBeenCalledWith('sub_1234567890', {
          cancel_at_period_end: true,
        });

        // Verify database update
        await mockSubscription.reload();
        expect(mockSubscription.cancel_at_period_end).toBe(true);
        expect(mockSubscription.canceled_at).toBeNull();
      });

      test('should cancel subscription immediately', async () => {
        const mockCanceledSubscription = {
          id: 'sub_1234567890',
          status: 'canceled',
          cancel_at_period_end: false,
          canceled_at: Math.floor(Date.now() / 1000),
        };

        stripe.subscriptions.update.mockResolvedValue(mockCanceledSubscription);

        const response = await request(app)
          .post('/api/subscriptions/cancel')
          .set('Authorization', authToken)
          .send({ subscriptionId: 'sub_1234567890', immediate: true })
          .expect(200);

        expect(response.body.success).toBe(true);
        expect(response.body.data.status).toBe('canceled');
        expect(response.body.data.cancelAtPeriodEnd).toBe(false);
        expect(response.body.data.canceledAt).toBeTruthy();

        // Verify Stripe call
        expect(stripe.subscriptions.update).toHaveBeenCalledWith('sub_1234567890', {
          cancel_at_period_end: false,
          cancellation_details: { reason: 'requested_by_customer' },
        });
      });
    });

    describe('Validation Errors', () => {
      test('should return 400 when subscriptionId is missing', async () => {
        const response = await request(app)
          .post('/api/subscriptions/cancel')
          .set('Authorization', authToken)
          .send({})
          .expect(400);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('subscriptionId is required');
      });

      test('should return 404 when subscription not found', async () => {
        const response = await request(app)
          .post('/api/subscriptions/cancel')
          .set('Authorization', authToken)
          .send({ subscriptionId: 'sub_nonexistent' })
          .expect(404);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Subscription not found');
      });

      test('should return 404 when subscription belongs to different user', async () => {
        // Create subscription for different user
        const otherUser = await User.create({
          address: '0x9876543210987654321098765432109876543210',
          email: require('../src/util/cryptoUtils').encryptEmail('other@example.com'),
          role: 'user',
          created_at: new Date(),
          updated_at: new Date(),
        });

        await Subscription.create({
          user_address: otherUser.address,
          stripe_subscription_id: 'sub_other_user',
          stripe_customer_id: 'cus_other',
          price_id: 'price_other',
          status: 'active',
          current_period_start: new Date(),
          current_period_end: new Date(),
          created_at: new Date(),
          updated_at: new Date(),
        });

        const response = await request(app)
          .post('/api/subscriptions/cancel')
          .set('Authorization', authToken)
          .send({ subscriptionId: 'sub_other_user' })
          .expect(404);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Subscription not found');
      });

      test('should return 401 when not authenticated', async () => {
        const response = await request(app)
          .post('/api/subscriptions/cancel')
          .send({ subscriptionId: 'sub_1234567890' })
          .expect(401);

        expect(response.body.success).toBe(false);
      });
    });

    describe('Error Handling', () => {
      test('should handle Stripe API errors gracefully', async () => {
        stripe.subscriptions.update.mockRejectedValue(new Error('Stripe API error'));

        const response = await request(app)
          .post('/api/subscriptions/cancel')
          .set('Authorization', authToken)
          .send({ subscriptionId: 'sub_1234567890' })
          .expect(500);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Stripe API error');
      });
    });
  });
});

const request = require('supertest');
const { app } = require('../src/index');
const { User } = require('../src/models');
const authService = require('../src/services/authService');

describe('Authentication Endpoints', () => {
  beforeEach(async () => {
    // Clean up database before each test
    await User.destroy({ where: {} });
  });

  describe('POST /api/auth/register', () => {
    const validUserData = {
      address: '0x1234567890123456789012345678901234567890',
      email: 'test@example.com',
      signature: '0xabcdef1234567890'
    };

    describe('Happy Path', () => {
      test('should register a new user successfully', async () => {
        const response = await request(app)
          .post('/api/auth/register')
          .send(validUserData)
          .expect(201);

        expect(response.body.success).toBe(true);
        expect(response.body.data).toHaveProperty('accessToken');
        expect(response.body.data).toHaveProperty('expiresIn');
        expect(response.body.data).toHaveProperty('tokenType');
        expect(response.body.data.user).toHaveProperty('address', validUserData.address);
        expect(response.body.data.user).toHaveProperty('role', 'user');

        // Verify user was created in database
        const user = await User.findOne({ where: { address: validUserData.address } });
        expect(user).toBeTruthy();
        expect(user.address).toBe(validUserData.address);
      });

      test('should set refresh token in secure cookie', async () => {
        const response = await request(app)
          .post('/api/auth/register')
          .send(validUserData)
          .expect(201);

        expect(response.headers['set-cookie']).toBeDefined();
        expect(response.headers['set-cookie'][0]).toContain('refreshToken');
        expect(response.headers['set-cookie'][0]).toContain('HttpOnly');
        expect(response.headers['set-cookie'][0]).toContain('Secure');
      });
    });

    describe('Validation Errors', () => {
      test('should return 400 when address is missing', async () => {
        const invalidData = { ...validUserData };
        delete invalidData.address;

        const response = await request(app)
          .post('/api/auth/register')
          .send(invalidData)
          .expect(400);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Address and email are required');
      });

      test('should return 400 when email is missing', async () => {
        const invalidData = { ...validUserData };
        delete invalidData.email;

        const response = await request(app)
          .post('/api/auth/register')
          .send(invalidData)
          .expect(400);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Address and email are required');
      });

      test('should return 400 when email format is invalid', async () => {
        const invalidData = {
          ...validUserData,
          email: 'invalid-email'
        };

        const response = await request(app)
          .post('/api/auth/register')
          .send(invalidData)
          .expect(400);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Invalid email format');
      });

      test('should return 400 when address format is invalid', async () => {
        const invalidData = {
          ...validUserData,
          address: 'invalid-address'
        };

        const response = await request(app)
          .post('/api/auth/register')
          .send(invalidData)
          .expect(400);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Invalid address format');
      });

      test('should return 400 when address is too short', async () => {
        const invalidData = {
          ...validUserData,
          address: '0x123'
        };

        const response = await request(app)
          .post('/api/auth/register')
          .send(invalidData)
          .expect(400);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Invalid address format');
      });

      test('should return 409 when user already exists', async () => {
        // Create user first
        await User.create({
          address: validUserData.address,
          email: require('../src/util/cryptoUtils').encryptEmail(validUserData.email),
          role: 'user',
          created_at: new Date(),
          updated_at: new Date(),
        });

        const response = await request(app)
          .post('/api/auth/register')
          .send(validUserData)
          .expect(409);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('User with this address already exists');
      });
    });

    describe('Edge Cases', () => {
      test('should handle database errors gracefully', async () => {
        // Mock database error
        const originalCreate = User.create;
        User.create = jest.fn().mockRejectedValue(new Error('Database error'));

        const response = await request(app)
          .post('/api/auth/register')
          .send(validUserData)
          .expect(500);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Database error');

        // Restore original method
        User.create = originalCreate;
      });
    });
  });

  describe('POST /api/auth/login', () => {
    const validLoginData = {
      address: '0x1234567890123456789012345678901234567890',
      signature: '0xabcdef1234567890'
    };

    describe('Happy Path', () => {
      test('should login user successfully', async () => {
        const response = await request(app)
          .post('/api/auth/login')
          .send(validLoginData)
          .expect(200);

        expect(response.body.success).toBe(true);
        expect(response.body.data).toHaveProperty('accessToken');
        expect(response.body.data).toHaveProperty('expiresIn');
        expect(response.body.data).toHaveProperty('tokenType');

        // Verify refresh token is set in cookie
        expect(response.headers['set-cookie']).toBeDefined();
        expect(response.headers['set-cookie'][0]).toContain('refreshToken');
      });
    });

    describe('Validation Errors', () => {
      test('should return 400 when address is missing', async () => {
        const invalidData = { ...validLoginData };
        delete invalidData.address;

        const response = await request(app)
          .post('/api/auth/login')
          .send(invalidData)
          .expect(400);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Address and signature are required');
      });

      test('should return 400 when signature is missing', async () => {
        const invalidData = { ...validLoginData };
        delete invalidData.signature;

        const response = await request(app)
          .post('/api/auth/login')
          .send(invalidData)
          .expect(400);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Address and signature are required');
      });

      test('should return 400 when both address and signature are missing', async () => {
        const response = await request(app)
          .post('/api/auth/login')
          .send({})
          .expect(400);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Address and signature are required');
      });
    });

    describe('Edge Cases', () => {
      test('should handle service errors gracefully', async () => {
        // Mock authService error
        const originalCreateTokens = authService.createTokens;
        authService.createTokens = jest.fn().mockRejectedValue(new Error('Service error'));

        const response = await request(app)
          .post('/api/auth/login')
          .send(validLoginData)
          .expect(500);

        expect(response.body.success).toBe(false);
        expect(response.body.error).toBe('Service error');

        // Restore original method
        authService.createTokens = originalCreateTokens;
      });
    });
  });

  describe('POST /api/auth/logout', () => {
    describe('Happy Path', () => {
      test('should logout user successfully', async () => {
        const response = await request(app)
          .post('/api/auth/logout')
          .expect(200);

        expect(response.body.success).toBe(true);
        expect(response.body.message).toBe('Logged out successfully');
      });
    });

    describe('Edge Cases', () => {
      test('should handle logout without token gracefully', async () => {
        const response = await request(app)
          .post('/api/auth/logout')
          .expect(200);

        expect(response.body.success).toBe(true);
      });
    });
  });

  describe('GET /api/auth/me', () => {
    describe('Happy Path', () => {
      test('should return user info when authenticated', async () => {
        // Create a mock token
        const mockToken = 'Bearer mock-token';
        const mockUser = {
          address: '0x1234567890123456789012345678901234567890',
          role: 'user'
        };

        // Mock authService.authenticate
        const originalAuthenticate = authService.authenticate;
        const mockMiddleware = (req, res, next) => {
          req.user = mockUser;
          next();
        };
        
        // Temporarily replace the middleware
        jest.doMock('../src/services/authService', () => ({
          authenticate: () => mockMiddleware
        }));

        const response = await request(app)
          .get('/api/auth/me')
          .set('Authorization', mockToken)
          .expect(200);

        expect(response.body.success).toBe(true);
        expect(response.body.data.address).toBe(mockUser.address);
        expect(response.body.data.role).toBe(mockUser.role);
      });
    });

    describe('Authentication Errors', () => {
      test('should return 401 when no token provided', async () => {
        // This test depends on the actual authentication middleware
        // The middleware should handle missing tokens
        const response = await request(app)
          .get('/api/auth/me')
          .expect(401);

        expect(response.body.success).toBe(false);
      });
    });
  });
});

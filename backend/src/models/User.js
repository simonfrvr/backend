const { DataTypes } = require('sequelize');
const BaseModel = require('./BaseModel');

class User extends BaseModel {
  static init(sequelize) {
    return super.init({
      address: {
        type: DataTypes.STRING(42),
        allowNull: false,
        unique: true,
        validate: {
          is: /^0x[a-fA-F0-9]{40}$/
        }
      },
      email: {
        type: DataTypes.STRING,
        allowNull: false,
        validate: {
          isEmail: true
        }
      },
      role: {
        type: DataTypes.ENUM('user', 'admin'),
        allowNull: false,
        defaultValue: 'user'
      },
      stripe_customer_id: {
        type: DataTypes.STRING,
        allowNull: true,
        unique: true
      },
      email_valid: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true
      },
      last_login_at: {
        type: DataTypes.DATE,
        allowNull: true
      },
      kyc_status: {
        type: DataTypes.ENUM('pending', 'approved', 'rejected'),
        allowNull: false,
        defaultValue: 'pending'
      },
      is_active: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: true
      }
    }, {
      sequelize,
      modelName: 'User',
      tableName: 'users',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      indexes: [
        {
          unique: true,
          fields: ['address']
        },
        {
          unique: true,
          fields: ['stripe_customer_id']
        },
        {
          fields: ['email']
        },
        {
          fields: ['role']
        }
      ]
    });
  }

  static associate(models) {
    User.hasMany(models.Subscription, {
      foreignKey: 'user_address',
      sourceKey: 'address',
      as: 'subscriptions'
    });
    User.hasMany(models.Vault, {
      foreignKey: 'owner_address',
      sourceKey: 'address',
      as: 'vaults'
    });
    User.hasMany(models.Beneficiary, {
      foreignKey: 'address',
      sourceKey: 'address',
      as: 'beneficiaries'
    });
    User.hasMany(models.RefreshToken, {
      foreignKey: 'user_address',
      sourceKey: 'address',
      as: 'refreshTokens'
    });
    User.hasMany(models.DeviceToken, {
      foreignKey: 'user_address',
      sourceKey: 'address',
      as: 'deviceTokens'
    });
  }

  async updateLastLogin() {
    this.last_login_at = new Date();
    return this.save();
  }

  async getActiveSubscriptions() {
    const { Subscription } = require('./index');
    return Subscription.findAll({
      where: {
        user_address: this.address,
        status: 'active'
      }
    });
  }

  toJSON() {
    const values = Object.assign({}, this.get());
    
    // Don't expose sensitive data
    delete values.email;
    
    return values;
  }
}

module.exports = User;

const { DataTypes } = require('sequelize');
const BaseModel = require('./BaseModel');

class Subscription extends BaseModel {
  static init(sequelize) {
    return super.init({
      user_address: {
        type: DataTypes.STRING(42),
        allowNull: false,
        references: {
          model: 'users',
          key: 'address'
        },
        onUpdate: 'CASCADE',
        onDelete: 'CASCADE'
      },
      stripe_subscription_id: {
        type: DataTypes.STRING,
        allowNull: false,
        unique: true
      },
      stripe_customer_id: {
        type: DataTypes.STRING,
        allowNull: false
      },
      price_id: {
        type: DataTypes.STRING,
        allowNull: false
      },
      status: {
        type: DataTypes.ENUM(
          'incomplete',
          'incomplete_expired',
          'trialing',
          'active',
          'past_due',
          'canceled',
          'unpaid',
          'paused'
        ),
        allowNull: false,
        defaultValue: 'incomplete'
      },
      current_period_start: {
        type: DataTypes.DATE,
        allowNull: false
      },
      current_period_end: {
        type: DataTypes.DATE,
        allowNull: false
      },
      trial_start: {
        type: DataTypes.DATE,
        allowNull: true
      },
      trial_end: {
        type: DataTypes.DATE,
        allowNull: true
      },
      canceled_at: {
        type: DataTypes.DATE,
        allowNull: true
      },
      cancel_at_period_end: {
        type: DataTypes.BOOLEAN,
        allowNull: false,
        defaultValue: false
      },
      ended_at: {
        type: DataTypes.DATE,
        allowNull: true
      },
      quantity: {
        type: DataTypes.INTEGER,
        allowNull: false,
        defaultValue: 1
      },
      metadata: {
        type: DataTypes.JSON,
        allowNull: true,
        defaultValue: {}
      }
    }, {
      sequelize,
      modelName: 'Subscription',
      tableName: 'subscriptions',
      timestamps: true,
      createdAt: 'created_at',
      updatedAt: 'updated_at',
      indexes: [
        {
          unique: true,
          fields: ['stripe_subscription_id']
        },
        {
          fields: ['user_address']
        },
        {
          fields: ['stripe_customer_id']
        },
        {
          fields: ['status']
        },
        {
          fields: ['price_id']
        },
        {
          fields: ['current_period_end']
        }
      ]
    });
  }

  static associate(models) {
    Subscription.belongsTo(models.User, {
      foreignKey: 'user_address',
      targetKey: 'address',
      as: 'user'
    });
  }

  async isActive() {
    return this.status === 'active' && new Date() <= this.current_period_end;
  }

  async isTrialing() {
    return this.status === 'trialing' && this.trial_end && new Date() <= this.trial_end;
  }

  async isCanceled() {
    return this.status === 'canceled' || this.cancel_at_period_end;
  }

  async getDaysUntilRenewal() {
    if (!this.current_period_end) return null;
    const now = new Date();
    const renewalDate = new Date(this.current_period_end);
    const diffTime = renewalDate - now;
    return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
  }

  async extendTrial(days) {
    if (!this.trial_end) {
      this.trial_end = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    } else {
      this.trial_end = new Date(this.trial_end.getTime() + days * 24 * 60 * 60 * 1000);
    }
    return this.save();
  }

  async updateStatus(newStatus, additionalData = {}) {
    this.status = newStatus;
    Object.assign(this, additionalData);
    return this.save();
  }

  toJSON() {
    const values = Object.assign({}, this.get());
    
    // Format dates for JSON response
    if (values.current_period_start) {
      values.current_period_start = values.current_period_start.toISOString();
    }
    if (values.current_period_end) {
      values.current_period_end = values.current_period_end.toISOString();
    }
    if (values.trial_start) {
      values.trial_start = values.trial_start.toISOString();
    }
    if (values.trial_end) {
      values.trial_end = values.trial_end.toISOString();
    }
    if (values.canceled_at) {
      values.canceled_at = values.canceled_at.toISOString();
    }
    if (values.ended_at) {
      values.ended_at = values.ended_at.toISOString();
    }
    
    return values;
  }
}

module.exports = Subscription;

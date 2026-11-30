import { mongo } from 'mongoose';
import { DeploymentConnectionTester } from './deployment-connection.tester';

describe('DeploymentConnectionTester MongoDB', () => {
  const tester = new DeploymentConnectionTester();
  const uri =
    'mongodb://app-user:fixture-password@db.example/app?proxyHost=proxy.example&proxyUsername=fixture&proxyPassword=fixture-token';

  afterEach(() => jest.restoreAllMocks());

  it('only shows the host and database after a successful connection', async () => {
    const connect = jest.spyOn(mongo.MongoClient.prototype, 'connect');
    connect.mockImplementation(function (this: mongo.MongoClient) {
      return Promise.resolve(this);
    });
    const command = jest
      .spyOn(mongo.Db.prototype, 'command')
      .mockResolvedValue({ ok: 1 });

    await expect(tester.testMongo(uri)).resolves.toEqual({
      target: 'mongodb',
      ok: true,
      message: '连接成功（mongodb://db.example/app）',
    });
    expect(command).toHaveBeenCalledWith({ ping: 1 });
  });

  it('uses a fixed message for driver errors with sensitive details', async () => {
    jest.spyOn(mongo.MongoClient.prototype, 'connect').mockRejectedValue(
      new mongo.MongoServerError({
        code: 18,
        message: 'Authentication failed for fixture-token',
      }),
    );

    await expect(tester.testMongo(uri)).resolves.toEqual({
      target: 'mongodb',
      ok: false,
      message: 'MongoDB 认证失败',
    });
  });
});

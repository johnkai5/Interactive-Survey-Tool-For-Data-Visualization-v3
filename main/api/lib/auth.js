const jwt = require("jsonwebtoken")

const secretKey = process.env.SECRET_KEY

exports.generateAuthToken = function (userId) {
  const payload = {
    sub: userId
  }
  return jwt.sign(payload, secretKey, { expiresIn: "24h" })
}

// visual-ui's edit tokens are signed with the same secret, so a valid signature alone
// does not make a login. A login has a user in `sub` and no audience; an edit token has
// an audience and no user. Throws like jwt.verify when the token is not a login.
function verifyLoginToken(token) {
  const payload = jwt.verify(token, secretKey)
  if (payload.aud !== undefined || payload.sub === undefined || payload.sub === null) {
    throw new Error("Not a login token")
  }
  return payload
}

exports.requireAuthentication = function (req, res, next) {
  //let token = req.cookies.access_token

  const authHeader = req.get("Authorization") || ""
  const authHeaderParts = authHeader.split(" ")
  const token = authHeaderParts[0] === "Bearer" ? authHeaderParts[1] : null
  
  try {
    const payload = verifyLoginToken(token)
    req.userid = payload.sub
    next()
  } catch (e) {
    res.status(401).send({
      error: "Valid authentication token required"
    })
  }
}

exports.checkAuthentication = function (req, res, next) {
  let token = req.cookies.access_token

  try {
    const payload = verifyLoginToken(token)
    req.userid = payload.sub
    next()
  } catch (e) {
    next()
  }
}